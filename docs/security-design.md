# Soiree Security Design and Audit Log

This document describes the security architecture, trust boundaries, verified controls, audit findings, and residual risks of Soiree. Keep it up to date after each security review so future reviewers and automated agents can inspect decisions against exact code paths.

## 1. Threat model and trust boundaries

Soiree is a multi-user event planner deployed on the public internet behind a TLS-terminating reverse proxy.

### Assets to protect

1. **Credentials and sessions:** User passwords, session tokens, one-time set-password tokens, WebAuthn credentials, and VAPID private keys.
2. **Plan and personal data:** Event details (names, dates, budgets, notes, tasks, attachments) and participant email addresses.
3. **Host and cluster network:** Internal Kubernetes services, cloud metadata endpoints (`169.254.169.254`), loopback listeners, and overlay networks (`100.64.0.0/10`, such as Tailscale).
4. **Availability:** Protection against Argon2id CPU/memory exhaustion, SSE stream exhaustion, unauthenticated storage fills, and mail/push relay abuse.

### Trust boundaries

- **Unauthenticated internet client -> HTTP server (`:8080`):** Only static assets, `/healthz`, `/readyz`, `/robots.txt`, and rate-limited authentication entry points are reachable without a session cookie.
- **Authenticated browser -> `/api/v1/*`:** Every route under `/api/v1/` enforces authentication and role checks on the server. The browser role state is advisory only.
- **Browser -> S3-compatible object store:** Uploads and downloads bypass the Go server through short-lived presigned URLs. The server enforces authorization, byte quotas, and safe inline MIME types.
- **Server -> Outbound SMTP and Web Push relays:** Outbound network calls originate from the application container and must not reach internal network targets.
- **Internal scraper -> Metrics listener (`:9090`):** Prometheus `/metrics` binds to a dedicated address (`SOIREE_METRICS_ADDR`) separate from public HTTP traffic.

## 2. Verified security controls

### 2.1 Password storage and authentication

- **Algorithm (`internal/auth/password.go`):** Argon2id (`Memory = 19 MiB`, `Time = 2`, `Threads = 1`, `KeyLen = 32`, `SaltLen = 16` from `crypto/rand`), compared with `crypto/subtle.ConstantTimeCompare`.
- **Input bounds (`internal/httpd/auth.go`):** Passwords require at least 12 characters and at most 1024 bytes (`maxPasswordLen`) so large payloads cannot force expensive hashing work.
- **Concurrency cap (`internal/auth/password.go`):** At most 4 concurrent Argon2id evaluations (`MaxConcurrentHashes = 4`) prevent memory exhaustion under credential-stuffing spikes.
- **Anti-enumeration (`internal/auth/password.go`, `internal/httpd/auth.go`):** Unknown accounts evaluate `DummyHash()` on login and password-reset flows. Login responses return uniform `401 invalid_credentials` errors.
- **Wire redaction (`internal/httpd/auth.go`, `internal/store/`):** `userDTO` omits `password_hash` by type separation. Audit log writes redact secrets.

### 2.2 Sessions and one-time tokens

- **Token format (`internal/auth/token.go`):** 256-bit `crypto/rand` values (`TokenBytes = 32`). Only SHA-256 digests (`HashToken`) are stored in PostgreSQL; plaintext tokens never persist on disk.
- **Cookie flags (`internal/httpd/authmw.go`):** `soiree_session` sets `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/`.
- **Lifetime and revocation (`internal/httpd/auth.go`, `internal/httpd/authmw.go`, `internal/httpd/sse.go`):**
  - Idle timeout: 7 days (slid at most once per hour).
  - Absolute maximum lifetime: 30 days.
  - Password changes rotate the caller's session and delete all other sessions for that user.
  - Disabling an account immediately deletes all sessions (`DeleteSessionsForUser`).
  - Open SSE streams re-verify session validity every 5 minutes (`sseSessionCheckInterval`) and enforce limits of 16 streams per user and 256 streams globally.
- **Cache safety (`internal/httpd/api.go`):** Every JSON API response, including `/api/v1/auth/*` and `/api/v1/users/*`, sets `Cache-Control: no-store`.

### 2.3 WebAuthn passkeys

- **Discoverable login (`internal/httpd/passkeys.go`):** `POST /api/v1/auth/passkeys/login/begin` performs no account lookup and returns identical response shapes for existing and non-existent emails.
- **Single-use challenges (`internal/store/passkeys.go`):** Challenges expire after 5 minutes (`passkeyChallengeTTL`), bind to ceremony type and user ID, and are atomically consumed by `DELETE ... RETURNING`.
- **Registration step-up (`internal/httpd/passkeys.go`, `internal/httpd/authmw.go`):** Registering a new passkey creates a credential that survives password changes. `POST /api/v1/auth/passkeys/register/finish` requires either a fresh session (`CreatedAt` within 15 minutes, `passkeyReauthWindow`) or a verified `currentPassword` (checked with Argon2id and billed to the login rate-limit buckets). Stale sessions without `currentPassword` receive `403 reauth_required`.
- **Cloned-authenticator check (`internal/httpd/passkeys.go`):** Non-zero signature counters must strictly advance.
- **Periodic cleanup (`internal/httpd/auth.go`):** `Auth.Sweep` removes expired sessions, spent password tokens, and expired `passkey_challenges`.

### 2.4 Authorization, CSRF, and rate limiting

- **Fail-closed API guard (`internal/httpd/api.go`, `internal/httpd/auth.go`):** The entire `/api/v1/` plan subtree sits behind `RequireWrite` (returns `503` if `auth == nil`). `viewer` is read-only; `editor` can modify plan data; `admin` is required for `/api/v1/users*` and `/api/v1/activity`.
- **Cross-origin write protection (`internal/httpd/server.go`):** Go standard library `http.NewCrossOriginProtection()` wraps the full HTTP mux (`sameOriginWrites`).
- **Rate limiting (`internal/httpd/ratelimit.go`, `internal/httpd/auth.go`, `internal/httpd/passkeys.go`):**
  - Separate token buckets cover per-IP, per-(IP, account), and global per-account attempts on login, password reset, password change, and stale-session passkey re-authentication.
  - `POST /api/v1/auth/passkeys/report` uses an isolated IP bucket and bounds body size to 2 KiB while stripping control characters from log fields.
  - `clientIP` honors `X-Forwarded-For` only when `SOIREE_TRUST_PROXY_HEADERS=true`, selects the rightmost proxy-appended entry, and masks IPv6 addresses to `/64`.

### 2.5 Browser XSS, CSP, SQL, S3, Mail, Web Push, and container runtime

- **CSP and DOM safety (`internal/httpd/server.go`, `web/src/`):** Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; object-src 'none'`). No inline scripts, no inline styles, and zero non-empty `innerHTML` or `eval` calls across `web/src/`. Enforced in headless Chromium by `e2e/tests/csp.spec.js`.
- **SQL safety (`internal/store/`):** All database statements use parameterized `pgx` queries.
- **Object storage attachments (`internal/httpd/attachments.go`, `internal/objstore/objstore.go`):**
  - Presigned PUT (15 minutes) and GET (1 minute) URLs; the server never proxies file bytes.
  - Exact byte-length and per-plan quota enforcement on upload completion.
  - Inline viewing (`viewableTypes`) allows only `image/jpeg`, `image/png`, `image/webp`, `image/gif`, and `application/pdf`. HTML and SVG are never served inline.
  - Server-side HEAD/DELETE calls disable HTTP redirects.
- **SMTP mailer (`internal/mailer/`):** Rejects `\r` and `\n` in header fields to prevent header injection, requires TLS, and sends one message per recipient to prevent address disclosure.
- **Web Push SSRF defense (`internal/httpd/push.go`, `internal/push/push.go`):**
  - Subscribe-time validation (`checkEndpoint`) requires `https://`, rejects `localhost`/`.localhost`, and rejects literal loopback, private, link-local, unspecified, multicast, IPv4-mapped IPv6, and CGNAT (`100.64.0.0/10`) IP addresses.
  - Send-time enforcement (`push.New`) installs a `net.Dialer.Control` hook (`rejectPrivateControl`) that inspects the resolved socket address immediately before `connect()`, blocking DNS rebinding to loopback, RFC 1918, `169.254.0.0/16`, `fc00::/7`, `fe80::/10`, multicast, or `100.64.0.0/10`.
  - Send-time HTTP client disables redirects (`http.ErrUseLastResponse`) so an endpoint cannot bounce outbound `POST` requests or signed VAPID `Authorization` headers to a second host.
- **Runtime hardening (`Dockerfile`, `cmd/soiree/main.go`):** Final image builds `FROM scratch` and runs as unprivileged `USER 65532:65532`. HTTP server configures explicit `ReadHeaderTimeout`, `IdleTimeout`, and graceful shutdown handling.

## 3. Audit log (2026-12-26)

Defensive source review of `internal/`, `cmd/`, `web/src/`, `api/openapi.yaml`, `Dockerfile`, and deployment manifests in `Yornik/sharkshere-gitops`.

### Findings remediated

1. **Medium - Blind SSRF via DNS rebinding and HTTP redirects in Web Push**
   - **Location:** `internal/push/push.go`, `internal/httpd/push.go`
   - **Original risk:** `checkEndpoint` rejected only literal private IPs and `localhost`. `push.New` used a plain `&http.Client{Timeout: requestTimeout}` with default redirect following and no dial-time IP validation. A compromised admin could register a public hostname resolving to internal cluster, cloud metadata, or Tailscale (`100.64.0.0/10`) addresses, or return an HTTP `302` redirect to an internal service while forwarding the VAPID `Authorization` header.
   - **Fix:** Added `net.Dialer.Control` (`rejectPrivateControl` / `isBlockedAddr`) rejecting non-public and CGNAT (`100.64.0.0/10`) resolved IPs at connect time, set `CheckRedirect` to `http.ErrUseLastResponse`, and added CGNAT rejection to `isInsideTheNetwork`. Verified with `TestProductionSenderBlocksLoopbackAtDialTime`, `TestSenderDoesNotFollowRedirects`, and `TestIsBlockedAddr`.

2. **Low - Passkey registration required no re-authentication on stale sessions**
   - **Location:** `internal/httpd/authmw.go`, `internal/httpd/passkeys.go`, `api/openapi.yaml`, `web/src/index.html`, `web/src/auth.js`
   - **Original risk:** Any active session (up to 30 days old) could register a new passkey without re-entering a password, allowing brief access to an unlocked browser to mint a persistent credential that survives password changes.
   - **Fix:** Stored `store.Session` in request context (`SessionFrom`), enforced a 15-minute fresh-session window (`passkeyReauthWindow`) or rate-limited Argon2id `currentPassword` verification on `POST /api/v1/auth/passkeys/register/finish`, documented `403 reauth_required` and `currentPassword` in `api/openapi.yaml`, and added progressive inline password confirmation in `Your account` while keeping Safari/iOS WebAuthn pre-warming intact on `register/begin`. Verified with `TestPasskeyRegistrationRequiresReauthOnStaleSession`.

3. **Low - Event metadata exposed in unauthenticated HTML shell in production**
   - **Location:** `Yornik/sharkshere-gitops` (`manifests/soiree/deployment.yaml`)
   - **Original risk:** `SOIREE_PUBLIC_EVENT_DETAILS` defaults to `true` (needed for database-free standalone mode), causing the public HTML shell and manifest to publish the event name, tagline, and date before login even though those values were encrypted in SOPS.
   - **Fix:** Set `SOIREE_PUBLIC_EVENT_DETAILS: "false"` in `manifests/soiree/deployment.yaml` so event metadata travels only in authenticated `GET /api/v1/auth/session` responses.

4. **Low - Dependabot vulnerability alerts disabled and passive passkey challenge cleanup**
   - **Location:** GitHub repository settings (`Yornik/soiree`), `internal/httpd/auth.go`
   - **Original risk:** Renovate's `vulnerabilityAlerts` 0-day fast-track could not fire while GitHub vulnerability alerts were turned off; expired `passkey_challenges` rows waited until the next ceremony insert to be pruned.
   - **Fix:** Enabled GitHub Dependabot vulnerability alerts on `Yornik/soiree` (immediately surfacing two test-only transitive alerts in `go.mod`: `github.com/klauspost/compress` via `promhttp.test` and `go.opentelemetry.io/otel/trace` via `testcontainers-go`, neither linked into the production binary) and added `DeleteExpiredPasskeyChallenges` to `Auth.Sweep`.

## 4. Residual risks and intentional trade-offs

Review these items first in future audits:

1. **No `__Host-` session cookie prefix (`internal/httpd/auth.go`):** Intentionally omitted so local `docker run` over plain HTTP on `localhost` continues to work. Production deployments behind HTTPS rely on the `Secure` attribute and HSTS at the reverse proxy.
2. **Passkey-only users with stale sessions (`internal/httpd/passkeys.go`):** An account with `PasswordHash == nil` cannot satisfy `currentPassword` after 15 minutes and must sign in again with an existing passkey before registering another device. Future work could add WebAuthn re-authentication if passwordless-only accounts become common.
3. **Public-internet Web Push POSTs (`internal/push/push.go`):** Dial-time blocking prevents SSRF against private/loopback/CGNAT networks, but a compromised admin can still register an arbitrary public HTTPS endpoint to receive digest POSTs once per reminder period. Mitigated by limiting digest delivery to `RoleAdmin` accounts and bounding payload size and request timeouts.
4. **S3 bucket policy and CORS assumptions (`internal/httpd/attachments.go`, `internal/objstore/`):** Presigned URL security depends on the deployment keeping the bucket private (no public `GetObject` policy) and restricting S3 CORS `AllowedOrigins` to the exact `SOIREE_BASE_URL` origin.
5. **Reverse proxy `X-Forwarded-For` trust (`internal/httpd/ratelimit.go`):** When `SOIREE_TRUST_PROXY_HEADERS=true`, rate limiting assumes the edge proxy overwrites or appends the real client IP as the rightmost `X-Forwarded-For` entry and does not expose `:8080` directly to the internet.
6. **GitHub branch protection on `main`:** `Yornik/soiree` currently has no required-checks branch protection rule configured on `main` (personal repo workflow). Consider enabling PR + CI status protection if additional maintainers join.

## 5. Checklist for future security reviews

When reviewing changes with stronger models or before major releases, verify:

- [ ] Every new route under `/api/v1/` mounts inside `RequireWrite`, `RequireAuth`, or `RequireRole(...)` and sets `Cache-Control: no-store`.
- [ ] Every new outbound HTTP or network client defines explicit timeouts, disables unintended redirects, and validates resolved IPs when targets are user-supplied.
- [ ] Every new frontend file under `web/src/` avoids `innerHTML` with non-empty values, inline `<script>` / `style=""`, and external asset origins, and passes `e2e/tests/csp.spec.js`.
- [ ] Every new sensitive account mutation (credential creation, email change, role change, token export) enforces step-up verification or admin authorization and logs an audit trail without leaking secrets.
- [ ] `govulncheck`, `golangci-lint`, `redocly lint`, reproducible build verification, and GitHub Dependabot alerts show zero unaddressed production vulnerabilities.
