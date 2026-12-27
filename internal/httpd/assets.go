package httpd

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"math/bits"
	"path"
	"sort"
	"strings"
	"sync"

	"github.com/andybalholm/brotli"
)

// Asset is one immutable, content-addressed file held in memory.
//
// Everything is prepared once at startup: hashing names the file, and the
// compressed variants are built ahead of time so no request ever pays for
// compression. The payloads are small enough that holding three copies is
// cheaper than the CPU, and far cheaper than the round trips we are trying
// to avoid for distant clients.
type Asset struct {
	URL         string
	ContentType string
	ETag        string
	Raw         []byte
	Gzip        []byte
	Brotli      []byte
}

// Assets is the built asset set, keyed by logical name (e.g. "app.js").
type Assets struct {
	byName map[string]*Asset
	byURL  map[string]*Asset
}

// URL returns the served path for a logical asset name. It returns the name
// itself if unknown, which shows up as an obvious 404 rather than a silent
// blank page.
func (a *Assets) URL(name string) string {
	if as, ok := a.byName[name]; ok {
		return as.URL
	}
	return "/assets/" + name
}

// Lookup finds an asset by its served URL.
func (a *Assets) Lookup(url string) (*Asset, bool) {
	as, ok := a.byURL[url]
	return as, ok
}

// Names returns every served asset URL, for the service worker precache list.
//
// Sorted, because the list goes into the worker verbatim and a map hands its
// keys out in a different order every time: unsorted, the same build serves a
// different worker on every start, and two replicas of it serve two. A browser
// byte-compares the worker, so that alone makes every returning client install
// it again and re-run its precache for a restart that changed nothing.
func (a *Assets) Names() []string {
	out := make([]string, 0, len(a.byURL))
	for u := range a.byURL {
		out = append(out, u)
	}
	sort.Strings(out)
	return out
}

var contentTypes = map[string]string{
	".js":          "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".woff2":       "font/woff2",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".webmanifest": "application/manifest+json",
	".json":        "application/json",
	".html":        "text/html; charset=utf-8",
}

// compressible reports whether pre-compressing is worth it. woff2 and most
// image formats are already compressed; running them through gzip costs
// memory and gains nothing.
func compressible(ct string) bool {
	return strings.HasPrefix(ct, "text/") ||
		strings.Contains(ct, "javascript") ||
		strings.Contains(ct, "json") ||
		strings.Contains(ct, "svg")
}

func contentType(name string) string {
	if ct, ok := contentTypes[path.Ext(name)]; ok {
		return ct
	}
	return "application/octet-stream"
}

// NewDocument hashes and pre-compresses a body without giving it a
// content-addressed URL. Used for the files served at a fixed path — the HTML
// shell and the service worker — which must stay revalidatable but should
// still go over the wire compressed.
func NewDocument(name string, body []byte) *Asset {
	sum := sha256.Sum256(body)
	hash := hex.EncodeToString(sum[:])[:8]
	ct := contentType(name)

	as := &Asset{
		ContentType: ct,
		ETag:        `"` + hash + `"`,
		Raw:         body,
	}
	as.compress()
	return as
}

// compress builds the encoded variants, keeping one only when it is smaller.
func (as *Asset) compress() {
	if !compressible(as.ContentType) {
		return
	}
	as.Gzip = gzipBytes(as.Raw)
	as.Brotli = brotliBytes(as.Raw)
	if len(as.Gzip) >= len(as.Raw) {
		as.Gzip = nil
	}
	if len(as.Brotli) >= len(as.Raw) {
		as.Brotli = nil
	}
}

// buildAsset hashes, compresses and registers one file under a
// content-addressed URL.
func (a *Assets) buildAsset(name string, body []byte) *Asset {
	as := NewDocument(name, body)
	hash := strings.Trim(as.ETag, `"`)
	ext := path.Ext(name)
	base := strings.TrimSuffix(name, ext)
	as.URL = fmt.Sprintf("/assets/%s.%s%s", base, hash, ext)

	a.byName[name] = as
	a.byURL[as.URL] = as
	return as
}

// BuildAssets prepares every static asset from the embedded source tree.
//
// Order matters: the font must be hashed before the stylesheet, because the
// stylesheet's url() reference is rewritten to the font's hashed path.
func BuildAssets(srcFS fs.FS) (*Assets, error) {
	a := &Assets{
		byName: make(map[string]*Asset),
		byURL:  make(map[string]*Asset),
	}

	// 1. Leaf assets that nothing else references by name.
	//
	// The PNG icons are for phones. A home screen does not take an SVG: iOS
	// wants the 180px apple-touch-icon, and Android will not offer to install
	// the page without 192 and 512px PNGs in the manifest. They are rendered
	// from favicon.svg by e2e/scripts/make-icons.js.
	leaves := []string{
		"fonts/bricolage-display.woff2", "favicon.svg",
		"icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
	}
	for _, name := range leaves {
		body, err := fs.ReadFile(srcFS, name)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", name, err)
		}
		// Flatten the fonts/ prefix so the stylesheet's relative url()
		// resolves against /assets/ without a subdirectory.
		a.buildAsset(path.Base(name), body)
	}

	// 2. Stylesheets, with font references rewritten to the hashed URL.
	stylesheets := []string{
		"styles.css",
		"design-v2-base.css",
		"design-v2-overview.css",
		"design-v2-budget.css",
		"design-v2-tasks.css",
		"guests.css",
	}
	fontName := []byte(path.Base(a.URL("bricolage-display.woff2")))
	for _, name := range stylesheets {
		css, err := fs.ReadFile(srcFS, name)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", name, err)
		}
		css = bytes.ReplaceAll(css, []byte("bricolage-display.woff2"), fontName)
		a.buildAsset(name, css)
	}

	// 3. Scripts. Hashed and served the same way: the planner, the accounts
	// surface, and the progressive UI enhancement modules for the modern
	// design mode.
	scripts := []string{
		"app.js",
		"auth.js",
		"ui-v2-overview.js",
		"ui-v2-budget.js",
		"ui-v2-tasks.js",
		"ui-guests.js",
	}
	for _, name := range scripts {
		js, err := fs.ReadFile(srcFS, name)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", name, err)
		}
		a.buildAsset(name, js)
	}

	return a, nil
}

// compressed remembers what each distinct input compressed to, for the life of
// the process.
//
// A running server builds its assets once, so in production this saves nothing
// and costs a few hundred kilobytes. It is here for the tests. Brotli at its
// highest setting takes about 0.8 s for the whole shell - and 8.4 s under the
// race detector, measured - and nearly every test in this package builds a
// server of its own, some sixty-five of them. That, not the database and not
// the hashing, is why `go test -race` on this package took ten minutes and then
// hit Go's ten-minute limit.
//
// Keyed by the content and nothing else, so it cannot serve one file's bytes
// for another's, and the output is exactly what compressing again would give:
// both encoders are deterministic, which the reproducible-build check in CI
// depends on already.
var compressed = struct {
	sync.Mutex
	gzip, brotli map[[sha256.Size]byte][]byte
}{
	gzip:   map[[sha256.Size]byte][]byte{},
	brotli: map[[sha256.Size]byte][]byte{},
}

func gzipBytes(b []byte) []byte {
	key := sha256.Sum256(b)
	compressed.Lock()
	defer compressed.Unlock()
	if out, ok := compressed.gzip[key]; ok {
		return out
	}
	out := gzipOnce(b)
	if out != nil {
		compressed.gzip[key] = out
	}
	return out
}

func brotliBytes(b []byte) []byte {
	key := sha256.Sum256(b)
	compressed.Lock()
	defer compressed.Unlock()
	if out, ok := compressed.brotli[key]; ok {
		return out
	}
	out := brotliOnce(b)
	if out != nil {
		compressed.brotli[key] = out
	}
	return out
}

func gzipOnce(b []byte) []byte {
	var buf bytes.Buffer
	w, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil
	}
	if _, err := w.Write(b); err != nil {
		return nil
	}
	if err := w.Close(); err != nil {
		return nil
	}
	return buf.Bytes()
}

// brotliWindow is the sliding window an input of n bytes is compressed with,
// in the log2 form the encoder takes.
//
// The encoder sizes its hash tables and ring buffer from the window rather
// than from the input, and its default window is 4 MiB - twenty times the
// largest file here. Compressing this set with it peaks at 84 MB of resident
// memory; sized to the files, at 31 MB. Both measured, on the assets as they
// stand.
//
// The window still has to cover the whole input, or the encoder cannot refer
// from the end of a file back to its beginning. A window of lgwin covers
// 2^lgwin - 16 bytes, which is what the +16 is for. The floor is 18 and not
// whatever fits, because at 18 every asset here compresses to exactly the size
// the 4 MiB window gives it, while auth.js is a byte larger at 17: bytes on
// the wire are what the compression is for, and the memory is only worth
// having while it costs none of them.
func brotliWindow(n int) int {
	lgwin := bits.Len(uint(n + 16))
	if lgwin < 18 {
		return 18
	}
	if lgwin > 22 {
		return 22 // the encoder's own default, and the ceiling here
	}
	return lgwin
}

func brotliOnce(b []byte) []byte {
	var buf bytes.Buffer
	w := brotli.NewWriterOptions(&buf, brotli.WriterOptions{
		Quality: brotli.BestCompression,
		LGWin:   brotliWindow(len(b)),
	})
	if _, err := w.Write(b); err != nil {
		return nil
	}
	if err := w.Close(); err != nil {
		return nil
	}
	return buf.Bytes()
}
