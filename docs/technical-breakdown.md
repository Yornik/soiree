# Technical Breakdown

This document describes the internal architecture of soiree. It covers runtime components, data synchronization, security boundaries, the embedded frontend pipeline, and release verification.

## 1. System architecture

soiree compiles into one static Go binary. The binary embeds all SQL migrations and frontend files with `//go:embed`. It runs in two modes:

- **Standalone mode (`DATABASE_URL` unset):** Serves only the frontend shell and assets. The browser stores state in `localStorage`.
- **Shared mode (`DATABASE_URL` set):** Connects to PostgreSQL, mounts `/api/v1`, streams live updates over Server-Sent Events (SSE), and runs optional SMTP, Web Push, and S3 attachment subsystems.

```mermaid
flowchart LR
    subgraph Client["User Browser"]
        UI["HTML + Vanilla JS<br/>(app.js, auth.js, ui-v2-*.js)"]
        CSS["Design Switch<br/>(New default / Classic)"]
        SW["Service Worker<br/>(sw.js cache + Push)"]
        LS["localStorage<br/>(soiree.v1 cache + device prefs)"]
        UI --- CSS
        UI --- LS
        UI --- SW
    end

    subgraph Binary["soiree Go Binary"]
        HTTP["HTTP Server (:8080)<br/>internal/httpd"]
        Assets["Embedded Asset Pipeline<br/>SHA-256 + Brotli/Gzip"]
        Auth["Auth & Sessions<br/>Argon2id + WebAuthn"]
        SSE["SSE Hub<br/>GET /api/v1/events"]
        Store["Typed Data Layer<br/>internal/store (pgx)"]
        Mig["Migration Runner<br/>internal/migrate"]
        Rem["Reminder Scheduler<br/>internal/reminders"]
        Metrics["Metrics Server (:9090)<br/>Prometheus /metrics"]

        HTTP --> Assets
        HTTP --> Auth
        HTTP --> SSE
        HTTP --> Store
        Auth --> Store
        Rem --> Store
        Mig --> Store
    end

    subgraph External["Backing Services (Optional / Shared Mode)"]
        PG[("PostgreSQL 19<br/>Plan, Users, Audit,<br/>LISTEN/NOTIFY")]
        S3[("S3 Object Storage<br/>Private Bucket")]
        SMTP["SMTP Relay<br/>Implicit TLS :465"]
        Push["Browser Push Service<br/>VAPID P-256"]
    end

    UI -- "HTTPS GET/PATCH/POST" --> HTTP
    SW -- "Precache /assets/*" --> HTTP
    SSE -- "text/event-stream" --> UI
    UI -- "Direct presigned PUT/GET" --> S3
    Store -- "pgxpool + LISTEN" --> PG
    HTTP -- "Sign V4 URLs" --> S3
    Auth -- "Invite / Reset mail" --> SMTP
    Rem -- "Digest mail" --> SMTP
    Rem -- "Signed push" --> Push
    Push -- "Push event" --> SW
```

## 2. Package layout

| Path | Responsibility |
|---|---|
| `cmd/soiree/` | Binary entrypoint, graceful shutdown, reproducible build tests, supply-chain policy tests. |
| `cmd/soiree-import/` | Offline CLI that converts `.ods`, `.csv`, and `.tsv` spreadsheets to soiree JSON. |
| `internal/auth/` | Argon2id password hashing and 256-bit one-time token generation. |
| `internal/config/` | Environment variable parsing, timezone offset validation, and fail-fast checks. |
| `internal/httpd/` | HTTP routing, asset hashing/compression, CSP headers, sessions, WebAuthn passkeys, SSE fanout, rate limiting, and Prometheus metrics. |
| `internal/mailer/` | Minimal implicit-TLS SMTP client with strict timeouts. |
| `internal/migrate/` | Advisory-locked SQL migration runner with pinned checksum verification. |
| `internal/objstore/` | Dependency-free AWS Signature V4 presigned URL signer for S3 uploads and downloads. |
| `internal/push/` | Web Push VAPID request signing and delivery (`404`/`410` endpoint pruning). |
| `internal/reminders/` | Advisory-locked deadline digest scheduler with at-most-once period ledger. |
| `internal/store/` | Typed PostgreSQL queries (`pgx/v5`), integer minor-unit money handling, optimistic locking, audit logging, and privacy export/erasure. |
| `migrations/` | Append-only numbered SQL schema migrations embedded into the binary. |
| `web/src/` | Vanilla HTML, CSS, JS, SVG icons, manifest, service worker, and subsetted `bricolage-display.woff2`. |
| `e2e/` | Playwright end-to-end test suite against live compiled binaries. |

## 3. Data model, sync, and optimistic concurrency

All monetary values are stored in PostgreSQL as integer minor units (`bigint`) to avoid floating-point rounding drift. On the HTTP wire, money fields serialize as exact decimal strings in major units (for example `"12490.00"` for EUR or `"66823000"` for IDR).

Every mutable entity (`settings`, `sponsors`, `budget_items`, `tasks`, `notes`, `users`) carries a monotonically increasing `revision` column.

```mermaid
sequenceDiagram
    participant A as Browser A
    participant S as soiree Server
    participant DB as PostgreSQL
    participant B as Browser B

    A->>S: PATCH /api/v1/budget-items/{id}<br/>(changed fields + revision: 4)
    S->>DB: UPDATE ... WHERE id=$1 AND revision=4<br/>+ INSERT change_log + NOTIFY plan_changed
    alt Revision matches
        DB-->>S: Updated row (revision: 5)
        S-->>A: 200 OK (row rev 5)
        DB-->>S: LISTEN notification
        S-->>B: SSE event (budget_items changed)
        B->>S: GET /api/v1/plan
        S-->>B: Current plan (3-way merge against shadow)
    else Revision stale (concurrent edit)
        DB-->>S: 0 rows updated
        S->>DB: SELECT current row (revision: 5)
        S-->>A: 409 Conflict (current row attached)
        A->>A: 3-way merge against client shadow<br/>(union sponsor sets; preserve active field edits)
        A->>S: Retry PATCH with revision: 5
    end
```

Key sync properties:
- **Debounced writes:** UI edits update in-memory state and `localStorage` synchronously, then flush to `/api/v1` after 500 ms (or immediately on `pagehide`).
- **Shadow state:** The browser retains the last server-confirmed snapshot per row in memory. Incoming SSE updates and `409 Conflict` responses merge three ways against that shadow so active typing is not overwritten.
- **Append-only audit log:** Every mutation writes a `change_log` entry in the same database transaction, recording actor, entity, and before/after values.

## 4. Embedded frontend pipeline and Design v2

soiree has no Node build pipeline for production assets. Go embeds `web/src/` directly, and `internal/httpd/assets.go` builds immutable `/assets/<name>.<hash>.<ext>` URLs once at startup.

```mermaid
flowchart TB
    Src["web/src/<br/>index.html, styles.css,<br/>design-v2-*.css, app.js,<br/>auth.js, ui-v2-*.js, font"]
    Embed["//go:embed src<br/>(web/embed.go)"]
    Build["BuildAssets() at Startup<br/>1. Hash leaf assets (font, icons)<br/>2. Rewrite font url() in CSS<br/>3. Hash & Brotli/Gzip compress all CSS/JS"]
    SWGen["sw.js Template<br/>Injects sorted PRECACHE list<br/>+ shell ETag version"]
    HTML["index.html Template<br/>data-design='modern'<br/>+ runtime config JSON block"]

    Src --> Embed --> Build
    Build --> SWGen
    Build --> HTML

    subgraph Runtime["Browser Execution (Strict CSP)"]
        Classic["Classic Mode<br/>:root[data-design='classic']<br/>uses untouched styles.css"]
        Modern["New Mode (Default)<br/>:root[data-design='modern']<br/>design-v2-{base,overview,budget,tasks}.css<br/>+ ui-v2-{overview,budget,tasks}.js"]
    end

    HTML --> Classic
    HTML --> Modern
```

### Design v2 architecture rules

1. **Zero-regression Classic switch:** `web/src/styles.css` remains unmodified. All New design CSS rules are scoped inside `@media screen` and `:root[data-design="modern"]`.
2. **Storage hygiene:** `modern` is the default and writes no `localStorage` key. Selecting **Classic** stores `soiree.design = "classic"` on the local device only.
3. **Progressive JS modules:** `app.js` exposes a small read/action bridge (`window.soiree.v2`) and dispatches `soiree:rendered`, `soiree:tab`, and `soiree:design` events. Three independent modules (`ui-v2-overview.js`, `ui-v2-budget.js`, `ui-v2-tasks.js`) attach filtering, quick-done actions, formatted previews, and sorting without mutating core DOM contracts or breaking existing tests.
4. **Print and high-contrast isolation:** `@media print` hides all modern-only controls and applies the clean paper layout from `styles.css`. `@media (forced-colors: active)` preserves active tab underlines, selected pill backgrounds, and focus outlines using system colors.
5. **Deterministic compression cache:** `internal/httpd/assets.go` caches Brotli and Gzip output by SHA-256 content hash and sizes the Brotli window to the asset length (`lgwin >= 18`), verified by `internal/httpd/assets_cache_test.go`.

## 5. Security model

Read [docs/security-design.md](security-design.md) for the full threat model, verified control inventory, audit log, and residual-risk checklist.

- **Strict CSP:** Default header is `default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'` (plus the S3 origin in `connect-src` when attachments are configured). No inline scripts, no inline `style=""` attributes, and no external CDNs. Verified in headless Chromium by `e2e/tests/csp.spec.js`.
- **Authentication:** Passwords use Argon2id (minimum 12 characters, maximum 1024 bytes). Sessions use `HttpOnly`, `SameSite=Lax`, `Secure` cookies with 7-day idle timeout and 30-day absolute expiry. WebAuthn passkeys activate automatically when `SOIREE_BASE_URL` provides a valid domain, and registering a new passkey on a session older than 15 minutes requires confirming the current password or signing in again.
- **Authorization:** Middleware wraps the entire `/api/v1` subtree. Viewers have read-only access; editors can modify plan data; only administrators can manage accounts and read the activity feed.
- **Anti-enumeration and rate limiting:** Login and password-reset endpoints perform constant-work fallbacks and separate per-IP and per-account token buckets.
- **Web Push SSRF protection:** Subscribe-time checks reject `localhost` and non-public IP literals (including CGNAT `100.64.0.0/10`). Send-time delivery validates resolved IPs in `net.Dialer.Control` before connecting and disables HTTP redirects.
- **Direct S3 attachments:** The server never proxies uploaded files. It signs time-limited PUT/GET URLs with exact size bounds and serves downloads using a strict inline allow-list (images and PDF inline; all other types forced as attachment downloads).
- **No search indexing:** With `SOIREE_ALLOW_INDEXING=false` (default), every response includes `X-Robots-Tag: noindex, nofollow` and `/robots.txt` disallows all crawlers.

## 6. Deadline reminders and Web Push

The scheduler in `internal/reminders/` sends deadline digests at most once per configured period across multiple replicas:

1. Acquire a PostgreSQL session advisory lock to elect one sender replica.
2. Check the `reminders_sent` period ledger and enforce a minimum cooloff gap of half a schedule period.
3. Compose overdue and in-window `budget_items.lock_by` and `tasks.due` entries; abort cleanly if the digest is empty or there are no recipients.
4. Claim the period row in `reminders_sent` **before** contacting SMTP or push relays (at-most-once semantics; crashes never cause duplicate mail storms).
5. Send one individual email per recipient (rendered per user language with `SOIREE_LOCALE` fallback; no shared `To:` leakage) and deliver Web Push payloads to active admin devices, pruning any subscription returning HTTP `404` or `410`.
6. Record `sent_at` confirmation and update Prometheus outcome counters.

## 7. Observability and supply chain

- **Metrics:** Exposed on a separate listener (`SOIREE_METRICS_ADDR`, default `:9090`) to avoid exposing `/metrics` through public reverse-proxy rules. Tracks HTTP latency, active SSE streams, reminder outcomes, and Go runtime stats.
- **Reproducible builds:** CI compiles the binary twice from clean trees (`-trimpath`, stripped symbols, fixed flags) and verifies identical SHA-256 digests.
- **Supply-chain tests:** `cmd/soiree/supplychain_test.go` and `cmd/soiree/release_test.go` enforce pinned GitHub Action commit digests, Renovate synchronization with `Dockerfile` toolchains, and CI check gating before container publishing. Releases publish Cosign keyless signatures and SPDX SBOM assets.
