# soiree

[![CI](https://github.com/Yornik/soiree/actions/workflows/ci.yaml/badge.svg)](https://github.com/Yornik/soiree/actions/workflows/ci.yaml)
[![Security Scan](https://github.com/Yornik/soiree/actions/workflows/scan.yaml/badge.svg)](https://github.com/Yornik/soiree/actions/workflows/scan.yaml)
[![Release](https://img.shields.io/github/v/release/Yornik/soiree?sort=semver&display_name=tag)](https://github.com/Yornik/soiree/releases)
[![License: MIT](https://img.shields.io/github/license/Yornik/soiree)](LICENSE)
[![Go Version](https://img.shields.io/github/go-mod/go-version/Yornik/soiree?logo=go&logoColor=white)](go.mod)
[![Container](https://img.shields.io/badge/ghcr.io-soiree-blue?logo=docker)](https://github.com/Yornik/soiree/pkgs/container/soiree)
[![Signed with Cosign](https://img.shields.io/badge/signed-cosign-0f766e)](docs/verifying-releases.md)
[![Renovate](https://img.shields.io/badge/renovate-enabled-brightgreen?logo=renovatebot)](renovate.json)

soiree is a shared budget and task planner for group events. It runs from one Go binary and one small container image.

Group events often rely on one spreadsheet that one person maintains. soiree replaces that spreadsheet with a shared ledger. Each participant sees what every budget line costs, which sponsor covers it, how much is paid, and which tasks remain open.

## Screenshots

All screenshots below show synthetic sample data (`Ada's 60th`) in the default **New** design. GitHub selects the dark or light image automatically from your theme. A **New / Classic** switch in the planner footer lets each user return to the classic design at any time.

### Overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/overview-light.png">
  <img alt="Overview tab showing the countdown timeline, money ledger, sponsor shares, open tasks, and watch list" src="docs/screenshots/overview-light.png">
</picture>

### Budget

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/budget-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/budget-light.png">
  <img alt="Budget tab showing ceiling settings, sponsor grid, status and sponsor filters, budget table, and totals summary strip" src="docs/screenshots/budget-light.png">
</picture>

### Tasks

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tasks-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/tasks-light.png">
  <img alt="Tasks tab showing status filters, overdue and owner filter controls, task table, and due-date indicators" src="docs/screenshots/tasks-light.png">
</picture>

## Key features

- **Budget ledger:** Track unit price, quantity, committed total, paid amount, and outstanding balance against a budget ceiling and inflation buffer.
- **Sponsor splits:** Assign each budget line to one or more sponsors. Split shared lines evenly or view full attribution per sponsor.
- **Task tracking:** Track task owner, due date, and status. Filter by status, overdue state, or owner, and sort by plan order or urgency.
- **Dual currency display:** Price the ledger in one ISO 4217 currency and show an optional second currency using an editable exchange rate.
- **Three interface languages:** Switch the interface between English, Dutch, and Indonesian in place without reloading the page.
- **Two visual designs:** Use the default **New** editorial ledger design or switch to **Classic** per device. Both designs support System, Light, Dark, high contrast, and print modes.
- **Live collaboration:** Connect PostgreSQL to enable user accounts, role-based access, Server-Sent Events (SSE) live updates, and an append-only audit history.
- **Offline support:** A service worker caches the application shell and hashed assets. Edits save locally first and sync when connectivity returns.
- **Direct S3 attachments:** Upload quotes, receipts, and floor plans directly from the browser to a private S3 bucket using server-signed URLs.
- **Deadline reminders:** Send weekly or custom-interval digests of upcoming and overdue deadlines by SMTP email and Web Push.
- **Zero third-party requests:** Serve all scripts, stylesheets, icons, and the subsetted display font from the application origin under a strict Content-Security-Policy (CSP).

## Quick start

### Shared deployment with PostgreSQL

Use `compose.yaml` to run soiree with a throwaway PostgreSQL 19 container:

```bash
docker compose up --build
```

Open <http://localhost:8080>.

### Standalone mode without a database

Run the container without `DATABASE_URL` to store the ledger in browser `localStorage`:

```bash
docker run --rm -p 8080:8080 \
  -e SOIREE_EVENT_NAME="Ada's 60th" \
  -e SOIREE_EVENT_TAGLINE="Harbour dinner and jazz" \
  -e SOIREE_EVENT_DATE="2027-02-12T18:30:00+01:00" \
  -e SOIREE_CURRENCY=EUR \
  -e SOIREE_DEMO_DATA=true \
  ghcr.io/yornik/soiree:latest
```

Open <http://localhost:8080>. When `DATABASE_URL` is unset, the server does not mount `/api/v1` routes.

For production setup, read [docs/operating.md](docs/operating.md). For system architecture and Mermaid diagrams, read [docs/technical-breakdown.md](docs/technical-breakdown.md).

## Configuration

soiree reads all configuration from environment variables at startup. No event data is compiled into the binary.

### Event settings

| Variable | Default | Description |
|---|---|---|
| `SOIREE_EVENT_NAME` | `A Celebration` | Page title, hero heading, and WebAuthn Relying Party display name. |
| `SOIREE_EVENT_TAGLINE` | *(empty)* | Subtitle under the event heading. |
| `SOIREE_EVENT_DATE` | *(empty)* | Event timestamp in RFC 3339 format with the event timezone offset (for example `2027-02-12T18:30:00+01:00`). Timestamps without an offset stop startup. |
| `SOIREE_CURRENCY` | `EUR` | Primary ISO 4217 currency code. Sets the minor-unit exponent used by the API. |
| `SOIREE_LOCALE` | `en-US` | Number and date formatting locale, plus fallback language when `SOIREE_LANGUAGE` is unset and its primary subtag is `en`, `nl`, or `id`. |
| `SOIREE_LANGUAGE` | *derived* | Optional default interface, account mail, and reminder language (`en`, `nl`, or `id`). Overrides the language derived from `SOIREE_LOCALE` without changing number formatting. |
| `SOIREE_LANGUAGES` | `en,nl,id` | Optional comma-separated list of enabled languages (subset of `en`, `nl`, `id`). Hides disabled flags from the language switcher and account language menus. |
| `SOIREE_SPONSORS_ENABLED` | `true` | Set `false` to disable sponsor tracking and hide the in-app sponsors switch across the deployment. Budget tracking remains active. |
| `SOIREE_SECONDARY_CURRENCY` | *(unset)* | Optional second display currency. Unset hides the secondary readout and exchange rate field. |
| `SOIREE_SECONDARY_LOCALE` | *primary locale* | Formatting locale for the secondary currency. |
| `SOIREE_BUDGET_CEILING` | `0` | Initial ceiling in whole major units for a fresh browser. In database mode, the stored `settings.ceiling` value takes precedence. |
| `SOIREE_DEMO_DATA` | `false` | Seed synthetic sample data into an empty browser ledger. |
| `SOIREE_PUBLIC_EVENT_DETAILS` | `true` | Publish event name, tagline, date, and ceiling seed in the public HTML shell. Set `false` (requires `DATABASE_URL`) to send event identity only after sign-in. |

### Server and security settings

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | *(unset)* | PostgreSQL connection string. Unset disables the API, accounts, live sync, reminders, and attachments. |
| `SOIREE_LISTEN_ADDR` | `:8080` | HTTP listen address for the planner and API. |
| `SOIREE_METRICS_ADDR` | `:9090` | Separate listen address for Prometheus `/metrics`. Must differ from `SOIREE_LISTEN_ADDR`. |
| `SOIREE_BASE_URL` | *(unset)* | External origin (for example `https://soiree.example.test`) used for mailed links and WebAuthn passkeys. Required when SMTP is set. |
| `SOIREE_INVITE_BASE_URL` | *(unset)* | Public guest invitation origin (for example `https://party.example.test`). Used for household invitation email links and organiser invite links. |
| `SOIREE_TRUST_PROXY_HEADERS` | `false` | Trust `X-Forwarded-For` for rate-limit client keys. Keep `false` unless behind a trusted proxy. |
| `SOIREE_ALLOW_INDEXING` | `false` | When `false`, serves a disallow-all `robots.txt` and `X-Robots-Tag: noindex, nofollow`. |
| `SOIREE_CSP` | `on` | Send the built-in strict Content-Security-Policy header (`on` or `off`). |
| `SOIREE_INTERNAL_LISTEN_ADDR` | *(unset)* | Optional ClusterIP-only listen address (for example `:8081`) for the private public-invite backend API. Must be paired with `SOIREE_INTERNAL_TOKEN` and `DATABASE_URL`. |
| `SOIREE_INTERNAL_TOKEN` | *(unset)* | Scoped bearer token (minimum 16 characters) for the private public-invite backend API. |

### Accounts

| Variable | Default | Description |
|---|---|---|
| `SOIREE_BOOTSTRAP_ADMIN` | *(unset)* | Email address of the initial administrator created on an empty database. |
| `SOIREE_BOOTSTRAP_PASSWORD` | *(unset)* | Initial password (minimum 12 characters) for `SOIREE_BOOTSTRAP_ADMIN`. |
| `SOIREE_PASSKEYS_ENABLED` | *derived* | Enabled automatically when `SOIREE_BASE_URL` has a valid domain. Set `false` to disable WebAuthn passkeys. |

### SMTP mail

Configure all required SMTP variables or leave all unset. Partial SMTP configuration stops startup.

| Variable | Default | Description |
|---|---|---|
| `SOIREE_SMTP_HOST` | *(unset)* | SMTP relay hostname. |
| `SOIREE_SMTP_PORT` | `465` | Implicit TLS port. |
| `SOIREE_SMTP_USER` | *(unset)* | SMTP username (must be paired with password). |
| `SOIREE_SMTP_PASSWORD` | *(unset)* | SMTP password (must be paired with username). |
| `SOIREE_SMTP_FROM` | *(unset)* | Sender email address for account links and deadline digests. |
| `SOIREE_INVITE_SMTP_FROM` | *`SOIREE_SMTP_FROM`* | Optional sender email address for guest household invitation emails (supports display names such as `Wedding RSVP <rsvp@example.test>`). |

### Deadline reminders

| Variable | Default | Description |
|---|---|---|
| `SOIREE_REMINDER_ENABLED` | `false` | Enable scheduled deadline digests. Sends to all active administrators (in each user's configured language, falling back to `SOIREE_LOCALE`) and `SOIREE_REMINDER_TO`. |
| `SOIREE_REMINDER_TO` | *(unset)* | Additional comma-, semicolon-, or newline-separated recipient addresses. |
| `SOIREE_REMINDER_SCHEDULE` | `weekly` | `daily`, `weekly`, `fortnightly`, or a Go duration (minimum `24h`). |
| `SOIREE_REMINDER_WINDOW_DAYS` | `14` | Look-ahead window in whole days. |
| `SOIREE_REMINDER_TZ` | `UTC` | IANA timezone that defines the calendar day for due-date checks. |

### Web Push

Set all three `SOIREE_VAPID_*` variables to enable push notifications. A partial set logs a warning and disables push.

| Variable | Default | Description |
|---|---|---|
| `SOIREE_VAPID_PUBLIC_KEY` | *(unset)* | Base64url-encoded uncompressed P-256 public key exposed to the browser. |
| `SOIREE_VAPID_PRIVATE_KEY` | *(unset)* | Base64url-encoded P-256 private scalar kept server-side. |
| `SOIREE_VAPID_SUBJECT` | *(unset)* | Contact `mailto:` or `https:` URI for the push service. |

### Attachments (S3)

Set all five `SOIREE_S3_*` variables or leave all unset. A partial set stops startup. The browser uploads and downloads directly against the bucket, so configure bucket CORS rules as documented in [docs/operating.md](docs/operating.md).

| Variable | Default | Description |
|---|---|---|
| `SOIREE_S3_ENDPOINT` | *(unset)* | S3-compatible endpoint reachable by user browsers. |
| `SOIREE_S3_REGION` | *(unset)* | Region used in AWS Signature V4 signing. |
| `SOIREE_S3_BUCKET` | *(unset)* | Private bucket name. |
| `SOIREE_S3_ACCESS_KEY_ID` | *(unset)* | Access key ID. |
| `SOIREE_S3_SECRET_ACCESS_KEY` | *(unset)* | Secret access key used only on the server to sign URLs. |
| `SOIREE_ATTACHMENT_MAX_MB` | `25` | Maximum size per file, enforced in signed upload parameters. |
| `SOIREE_ATTACHMENTS_TOTAL_MB` | `2048` | Maximum total size of all attachments in the deployment. |

## API specification

[`api/openapi.yaml`](api/openapi.yaml) specifies the HTTP API in OpenAPI 3.1. Build static HTML documentation locally with Redocly:

```bash
npx @redocly/cli@2.98.0 build-docs api/openapi.yaml -o /tmp/soiree-api.html
```

Key wire rules:
- Money values travel as decimal strings in major units, never as JSON floating-point numbers.
- Mutable writes include the last read `revision`. Stale writes return `409 Conflict` with the current server row.
- `PATCH` payloads distinguish omitted fields (unchanged) from explicit `null` values (cleared).

CI validates `api/openapi.yaml` with `redocly lint` and checks routes, schemas, and error codes against a live server in `internal/httpd/openapi_test.go`.

## Payload and performance

The Go binary embeds `web/src/` at compile time. At startup, `internal/httpd/assets.go` hashes every asset, pre-compresses compressible files with Brotli and Gzip, and caches them in memory. No asset build tool runs during build or deployment.

Measured Brotli transfer sizes from the running binary (no database):

| Asset | Brotli size | Notes |
|---|---|---|
| HTML shell (`/`) | 5.3 kB | Includes inline SVG flags and config JSON |
| Classic stylesheet (`styles.css`) | 21.4 kB | Preserved intact for Classic mode and print |
| Design v2 stylesheets (4 files) | 13.4 kB | `base` 2.7 kB, `overview` 3.8 kB, `budget` 3.5 kB, `tasks` 3.4 kB |
| Planner script (`app.js`) | 81.2 kB | `defer`, does not block first paint |
| Accounts script (`auth.js`) | 36.0 kB | `defer`, three languages |
| Design v2 scripts (3 files) | 13.4 kB | `defer`, `overview` 2.1 kB, `budget` 5.5 kB, `tasks` 5.8 kB |
| Display font (`bricolage-display.woff2`) | 69.1 kB | Subsetted SIL OFL variable font, `font-display: swap` |

## Documentation

- [docs/technical-breakdown.md](docs/technical-breakdown.md): System architecture, Mermaid diagrams, sync protocol, security model, and asset pipeline.
- [docs/architecture.md](docs/architecture.md): Detailed design history and rationale.
- [docs/operating.md](docs/operating.md): Production setup, PostgreSQL, SMTP, Web Push, S3 CORS, backups, and upgrades.
- [docs/verifying-releases.md](docs/verifying-releases.md): Cosign signature and SBOM verification steps.

## Development

Only the Go toolchain (`go 1.27.5`) is required to build and run unit tests:

```bash
go test -short ./...
go run ./cmd/soiree
SOIREE_DEMO_DATA=true go run ./cmd/soiree
```

Run the full Go test suite (requires Docker for PostgreSQL and MinIO testcontainers):

```bash
go test ./...
```

Run the Playwright browser test suite:

```bash
cd e2e && npm ci && npx playwright install chromium && npm test
```

### Importing a spreadsheet

Use `cmd/soiree-import` to convert `.ods`, `.csv`, or `.tsv` files into the JSON format accepted by **Import data**:

```bash
go run ./cmd/soiree-import -list-sheets plan.ods
go run ./cmd/soiree-import -detect plan.ods > mapping.json
go run ./cmd/soiree-import -mapping mapping.json -o plan.json plan.ods
```

### Regenerating assets

- **App icons (`web/src/icons/`):** Run `cd e2e && node scripts/make-icons.js` after editing `web/src/favicon.svg`.
- **Display font (`web/src/fonts/bricolage-display.woff2`):** Subset [Bricolage Grotesque][bricolage] with `fonttools` (`opsz: 14..96`, `wdth: 87`, `wght: 500..800`, Latin + Latin-1 + Latin Extended-A).

## Contributing and security

Read [CONTRIBUTING.md](CONTRIBUTING.md) for build gates and review rules, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards.

Report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/Yornik/soiree/security/advisories/new). See [SECURITY.md](SECURITY.md) for scope and response rules, [docs/security-design.md](docs/security-design.md) for the security architecture, audit log, and residual risks, and [docs/public-invite-api.md](docs/public-invite-api.md) for the private public-invite API.

## License

MIT License. See [LICENSE](LICENSE).

The embedded Bricolage Grotesque display font is licensed under the [SIL Open Font License 1.1][ofl]. See [LICENSES/OFL-Bricolage-Grotesque.txt](LICENSES/OFL-Bricolage-Grotesque.txt).

[bricolage]: https://github.com/ateliertriay/bricolage
[ofl]: https://openfontlicense.org/
