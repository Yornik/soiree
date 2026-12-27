// Package httpd serves the soiree frontend.
//
// The whole site is held in memory: assets are hashed, pre-compressed and
// served with immutable cache headers, and the HTML shell is rendered once at
// startup. There is no disk I/O on the request path.
package httpd

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html/template"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	texttemplate "text/template"
	"time"

	"github.com/Yornik/soiree/internal/config"
	"github.com/Yornik/soiree/internal/store"
)

// Build information, overridden at link time with -ldflags.
var (
	Version = "dev"
	Commit  = "none"
)

// Server is the HTTP handler set.
type Server struct {
	cfg     config.Config
	assets  *Assets
	metrics *Metrics

	// store is nil when no DSN is configured. That is a supported deployment
	// rather than a broken one — the binary then serves the frontend alone —
	// so every use of it is guarded rather than assumed.
	store *store.Store

	// Served at fixed paths, so they carry an ETag and are revalidated
	// rather than cached hard — but still pre-compressed.
	index *Asset
	sw    *Asset

	// auth is the accounts surface, nil when the deployment has no database.
	auth *Auth

	// live is the change fan-out behind GET /api/v1/events, nil for the same
	// reason store is: no database, no live sync, no route. It holds no
	// connection until the first client subscribes. See sse.go.
	live *changeHub

	// robots is rendered once from the configuration, like the shell.
	robots *Asset

	// files is the attachments surface, nil when no bucket is configured.
	files *Attachments

	// inviteMailer sends guest household invitation emails, nil when SMTP or
	// SOIREE_INVITE_BASE_URL is not configured.
	inviteMailer InviteMailer
}

// WithAuth attaches the accounts, sessions and roles surface.
//
// Separate from New because it is optional: a process with no DATABASE_URL
// serves the static shell and nothing else, which is what `docker run` with no
// arguments does and what the image smoke test checks.
func (s *Server) WithAuth(a *Auth) *Server {
	s.auth = a
	return s
}

// WithInviteMailer attaches the guest household invitation mailer.
func (s *Server) WithInviteMailer(m InviteMailer) *Server {
	s.inviteMailer = m
	return s
}

// Option adjusts a Server as it is built.
type Option func(*Server)

// WithStore attaches the data layer, which is what turns the API on. Without
// it there are no /api/v1 routes at all.
func WithStore(st *store.Store) Option {
	return func(s *Server) { s.store = st }
}

// New builds a Server from the embedded source tree and the configuration.
func New(cfg config.Config, srcFS fs.FS, opts ...Option) (*Server, error) {
	assets, err := BuildAssets(srcFS)
	if err != nil {
		return nil, err
	}

	s := &Server{cfg: cfg, assets: assets, metrics: NewMetrics(Version, Commit)}
	for _, opt := range opts {
		opt(s)
	}
	// Built here rather than in routeAPI so that it is built exactly once per
	// Server — its subscriber gauge registers on this server's registry, and
	// Handler() may be called more than once.
	if s.store != nil {
		s.live = newChangeHub(s.store, s.metrics, slog.Default())
	}

	if err := s.renderManifest(srcFS); err != nil {
		return nil, err
	}
	if err := s.renderIndex(srcFS); err != nil {
		return nil, err
	}
	if err := s.renderServiceWorker(srcFS); err != nil {
		return nil, err
	}
	s.renderRobots()
	return s, nil
}

// indexData is the template context for the HTML shell.
//
// EventName and Tagline are what the shell may say rather than what this
// deployment is called: both come from config.ShellEventName, which answers
// with the product's name on a deployment that keeps the event's own off a
// page anybody with the URL can fetch. See config.SessionEventDetails for
// where they travel instead.
type indexData struct {
	EventName  string
	Tagline    string
	ConfigJSON template.JS
	assets     *Assets
}

// Asset resolves a logical asset name to its hashed URL from the template.
func (d indexData) Asset(name string) string { return d.assets.URL(name) }

// literals is what the two templates that are not HTML write their values
// with. The service worker is a script and the manifest is JSON, and
// html/template reads both as the text of a page: it rewrote the bare "<" of a
// `for` loop in the worker to "&lt;", a syntax error that left every browser
// without a worker, and it wrote an apostrophe in the event's name into the
// manifest as "&#39;", which is what then stood under the icon on a phone.
// text/template leaves the file alone, and `json` quotes a value for both:
// a JSON string is a JavaScript string, and encoding/json escapes <, > and &.
var literals = texttemplate.FuncMap{
	"json": func(v any) (string, error) {
		b, err := json.Marshal(v)
		return string(b), err
	},
}

func (s *Server) renderManifest(srcFS fs.FS) error {
	raw, err := fs.ReadFile(srcFS, "manifest.webmanifest")
	if err != nil {
		return fmt.Errorf("read manifest: %w", err)
	}
	tmpl, err := texttemplate.New("manifest").Funcs(literals).Parse(string(raw))
	if err != nil {
		return fmt.Errorf("parse manifest: %w", err)
	}
	var buf bytes.Buffer
	if err := tmpl.Execute(&buf, indexData{
		EventName: s.cfg.ShellEventName(),
		assets:    s.assets,
	}); err != nil {
		return fmt.Errorf("render manifest: %w", err)
	}
	s.assets.buildAsset("manifest.webmanifest", buf.Bytes())
	return nil
}

func (s *Server) renderIndex(srcFS fs.FS) error {
	raw, err := fs.ReadFile(srcFS, "index.html")
	if err != nil {
		return fmt.Errorf("read index.html: %w", err)
	}
	tmpl, err := template.New("index").Parse(string(raw))
	if err != nil {
		return fmt.Errorf("parse index.html: %w", err)
	}
	cfgJSON, err := s.cfg.ClientJSON()
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	if err := tmpl.Execute(&buf, indexData{
		EventName: s.cfg.ShellEventName(),
		Tagline:   s.cfg.ShellTagline(),
		// Safe as template.JS: this is our own marshalled struct, and it
		// lands inside a non-executable application/json data block.
		ConfigJSON: template.JS(cfgJSON),
		assets:     s.assets,
	}); err != nil {
		return fmt.Errorf("render index.html: %w", err)
	}
	s.index = NewDocument("index.html", buf.Bytes())
	return nil
}

func (s *Server) renderServiceWorker(srcFS fs.FS) error {
	raw, err := fs.ReadFile(srcFS, "sw.js")
	if err != nil {
		return fmt.Errorf("read sw.js: %w", err)
	}
	tmpl, err := texttemplate.New("sw").Funcs(literals).Parse(string(raw))
	if err != nil {
		return fmt.Errorf("parse sw.js: %w", err)
	}
	// The cache name is derived from the shell's ETag, so a new build
	// invalidates the old cache automatically.
	var buf bytes.Buffer
	if err := tmpl.Execute(&buf, struct {
		Version string
		Assets  []string
	}{
		Version: strings.Trim(s.index.ETag, `"`),
		Assets:  s.assets.Names(),
	}); err != nil {
		return fmt.Errorf("render sw.js: %w", err)
	}
	s.sw = NewDocument("sw.js", buf.Bytes())
	return nil
}

// renderRobots builds robots.txt from the configuration.
//
// The disallowing form names no paths and no crawlers: a list of paths worth
// excluding is a map of where to look, and naming individual bots means
// maintaining a list that is out of date the week it is written.
func (s *Server) renderRobots() {
	body := "User-agent: *\nDisallow: /\n"
	if s.cfg.AllowIndexing {
		body = "User-agent: *\nAllow: /\n"
	}
	s.robots = NewDocument("robots.txt", []byte(body))
}

// Handler returns the routed handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/assets/", s.serveAsset)
	mux.HandleFunc("/sw.js", s.serveServiceWorker)

	// Liveness: the process is up. Deliberately checks nothing else — a
	// liveness probe that depends on a downstream turns that downstream's
	// outage into a restart loop here.
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok\n"))
	})

	// Readiness: this instance can serve traffic, which with a database
	// configured means the database is reachable.
	mux.HandleFunc("/readyz", s.serveReadyz)

	// /metrics is deliberately absent: it lives on MetricsHandler, behind its
	// own listener. The ingress route in front of this handler has no path
	// constraint, so anything registered here is world-readable, and
	// soiree_build_info would hand out the running version and commit. A
	// request for it lands on the 404 below — and is still counted under
	// route="metrics", which is what makes a stale ServiceMonitor or a scanner
	// probing the public path visible rather than silent.

	// The API exists only when there is something behind it. With no DSN these
	// paths are never registered, so /api/v1/... falls through to the 404 below
	// and the frontend is served exactly as it was before this milestone.
	if s.store != nil {
		s.routeAPI(mux)
	}

	// /api/v1/auth/... and /api/v1/users/...; the rest of /api/v1 belongs to
	// the REST API and registers on this same mux.
	if s.auth != nil {
		s.auth.Register(mux)
	}

	mux.HandleFunc("/robots.txt", s.serveRobots)

	mux.HandleFunc("/", s.serveIndex)

	return securityHeaders(s.cfg.AllowIndexing, s.contentSecurityPolicy())(
		s.metrics.instrument(sameOriginWrites(mux)))
}

// sameOriginWrites refuses a write that a browser says came from another
// origin.
//
// The session cookie is SameSite=Lax, and a site is wider than an origin: a
// page on a sibling subdomain, or on another port of localhost, is same-site,
// so a form it submits arrives with the session attached. Such a form cannot
// send application/json, but it can send text/plain whose bytes are JSON, and
// nothing here reads the request's Content-Type. That was enough to invite an
// admin at an address of the form's choosing.
//
// Sec-Fetch-Site is the browser's own statement of where a request came from,
// and a page cannot set it. A browser from before 2023 sends none, and then
// Origin is compared with Host. With neither header the caller is not a
// browser: curl and the e2e suite have no ambient session for anybody to
// borrow, and are let through. GET, HEAD and OPTIONS always pass, which is
// what lets the link in a mail still arrive logged in, and is safe while no
// GET here changes anything.
//
// Around the whole mux rather than the API subtree, so a route added later is
// covered without anybody remembering to, and inside instrument, so a refusal
// is counted like any other answer.
func sameOriginWrites(next http.Handler) http.Handler {
	cop := http.NewCrossOriginProtection()
	cop.SetDenyHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusForbidden, "cross_origin", "this request came from another origin")
	}))
	return cop.Handler(next)
}

// MetricsHandler returns the handler for the private metrics listener.
//
// Separate from Handler so the exposition is reachable only on the port
// cfg.MetricsAddr binds, which the public ingress does not route to. The path
// stays inside this package rather than becoming main's business: a
// ServiceMonitor scrapes /metrics, and it should not be possible to move it by
// editing the wrong file.
//
// Not instrumented and not wrapped in securityHeaders. Counting scrapes would
// have the exposition report on the act of reading it, and a scraper is not a
// browser — there is no framing or sniffing to defend against on a port nothing
// else can reach.
func (s *Server) MetricsHandler() http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/metrics", s.metrics.Handler())
	return mux
}

// serveReadyz reports whether this instance can serve traffic.
//
// Unlike /healthz it does check the database, because an instance that cannot
// reach it cannot answer an API request — and the point of readiness is to take
// such an instance out of rotation without restarting it.
func (s *Server) serveReadyz(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")

	if s.store != nil {
		ctx, cancel := context.WithTimeout(r.Context(), readyzTimeout)
		defer cancel()
		if err := s.store.Ping(ctx); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte("database unreachable\n"))
			return
		}
	}

	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte("ready\n"))
}

// securityHeaders sets the headers that do not depend on the reverse proxy.
// HSTS still does: it is a promise about TLS, and this binary speaks plain
// HTTP and cannot see where TLS terminates, so that one stays at the ingress.
// The Content-Security-Policy does not: it describes the page, and this is
// where the page is built.
//
// csp is empty when the deployment has said its proxy sends one instead.
func securityHeaders(allowIndexing bool, csp string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := w.Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("Referrer-Policy", "no-referrer")
			h.Set("X-Frame-Options", "DENY")
			if csp != "" {
				h.Set("Content-Security-Policy", csp)
			}

			// robots.txt is a request, not a control: it asks a crawler not to
			// fetch, and says nothing to one that already has the URL from a
			// link, a referrer log or a shared screenshot. X-Robots-Tag is the
			// instruction that keeps a page out of an index once it has been
			// fetched anyway, which is the case that matters here.
			if !allowIndexing {
				h.Set("X-Robots-Tag", "noindex, nofollow")
			}
			next.ServeHTTP(w, r)
		})
	}
}

// contentSecurityPolicy is the policy this binary sends, built once from the
// configuration, or "" when SOIREE_CSP=off.
//
// The page is written to this policy, with no script that executes inline and
// no `style=` attribute, and the browser is the only thing that can hold it to
// that. It can only do so if something sends the policy, and a proxy that
// writes it out by hand leaves the rule true only for the deployments that
// did. Sending it from here puts the browser tests under it as well, and
// gives a bare `docker run` the same page a proxied deployment gets.
//
// connect-src is the one line the binary knows better than any proxy: the
// browser uploads to the bucket itself, so the policy has to name that origin,
// and the bucket that signs those uploads is asked for it here. Copied into a
// proxy by hand it is a string that drifts, and an upload it no longer matches
// fails in the browser with nothing in any server log. Asking the store rather
// than reading the endpoint a second time is what keeps the policy and the
// signature about the same origin: the store signs for the host a browser
// actually sends, which is not always the host as it was written down.
//
// Two things are deliberately absent. `upgrade-insecure-requests` would break
// the plain-HTTP deployment the comment above is about. HSTS belongs to
// whatever terminates TLS.
func (s *Server) contentSecurityPolicy() string {
	if s.cfg.DisableCSP {
		return ""
	}

	connect := "connect-src 'self'"
	// No attachment surface means no route to upload through and no control
	// on the page, so there is nothing for the policy to allow.
	if s.files != nil {
		// Sources are separated by spaces and directives by semicolons, so an
		// origin carrying either would not be a source here but a directive of
		// its own, and one not named above is one the browser would obey.
		// Nothing that resolves has such a host, so no working deployment
		// loses its bucket this way.
		if origin := s.files.bucket.Origin(); origin != "" && !strings.ContainsAny(origin, " ;,") {
			connect += " " + origin
		}
	}

	return strings.Join([]string{
		"default-src 'self'",
		"base-uri 'self'",
		"frame-ancestors 'none'",
		"form-action 'self'",
		"object-src 'none'",
		"script-src 'self'",
		"style-src 'self'",
		// The one scheme any of these allows, and only for an image, which
		// cannot execute whatever it turns out to be.
		"img-src 'self' data:",
		"font-src 'self'",
		connect,
	}, "; ")
}

// serveRobots answers crawlers.
//
// Served from here rather than as a static asset because it is the one file
// whose content depends on configuration, and because it must live at a fixed
// path: a content-addressed /assets/robots.<hash>.txt is not a place any
// crawler looks.
func (s *Server) serveRobots(w http.ResponseWriter, r *http.Request) {
	// Short, not immutable. Flipping SOIREE_ALLOW_INDEXING should take effect
	// in an hour rather than whenever a crawler happens to forget.
	w.Header().Set("Cache-Control", "public, max-age=3600")
	serveBody(w, r, "text/plain; charset=utf-8", s.robots.ETag,
		s.robots.Raw, s.robots.Gzip, s.robots.Brotli)
}

func (s *Server) serveIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	// The shell is never cached hard: it carries the hashed asset URLs, so it
	// is the one file that must be revalidated for a deploy to take effect.
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", s.index.ETag)
	serveBody(w, r, s.index.ContentType, s.index.ETag, s.index.Raw, s.index.Gzip, s.index.Brotli)
}

func (s *Server) serveServiceWorker(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", s.sw.ETag)
	serveBody(w, r, s.sw.ContentType, s.sw.ETag, s.sw.Raw, s.sw.Gzip, s.sw.Brotli)
}

func (s *Server) serveAsset(w http.ResponseWriter, r *http.Request) {
	as, ok := s.assets.Lookup(r.URL.Path)
	if !ok {
		http.NotFound(w, r)
		return
	}
	// Content-addressed: the URL changes whenever the bytes do, so this can
	// be cached for a year. This is what makes repeat visits cost nothing,
	// which matters most for clients far from the origin.
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("ETag", as.ETag)
	serveBody(w, r, as.ContentType, as.ETag, as.Raw, as.Gzip, as.Brotli)
}

// serveBody writes the best-encoded variant the client accepts, handling
// conditional requests and HEAD.
func serveBody(w http.ResponseWriter, r *http.Request, ct, etag string, raw, gz, br []byte) {
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Add("Vary", "Accept-Encoding")

	if match := r.Header.Get("If-None-Match"); match != "" && etagMatches(match, etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	body := raw
	accept := r.Header.Get("Accept-Encoding")
	switch {
	case br != nil && strings.Contains(accept, "br"):
		h.Set("Content-Encoding", "br")
		body = br
	case gz != nil && strings.Contains(accept, "gzip"):
		h.Set("Content-Encoding", "gzip")
		body = gz
	}

	h.Set("Content-Length", fmt.Sprint(len(body)))
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

// etagMatches implements the If-None-Match comparison, including the list
// form and the weak prefix.
func etagMatches(header, etag string) bool {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(part)
		if part == "*" || part == etag || strings.TrimPrefix(part, "W/") == etag {
			return true
		}
	}
	return false
}

// ReadTimeout and friends, kept here so main stays small.
const (
	ReadHeaderTimeout = 10 * time.Second
	ReadTimeout       = 30 * time.Second
	WriteTimeout      = 60 * time.Second
	IdleTimeout       = 120 * time.Second
)
