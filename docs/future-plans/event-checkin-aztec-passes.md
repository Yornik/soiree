# Event Check-In with Signed Aztec Passes

Status: Proposed future plan.
Scope: `soiree`, `soiree-public-invite`, and a dedicated check-in web surface (`check-in.example.test`).

This specification defines day-of-event entry passes and browser-based door check-in for Soiree.
It covers pass signing, Aztec rendering, door device pairing, offline verification, and online replay checks.

## Terminology

Use one term for each concept across code, APIs, and documentation:

| Term | Definition |
| --- | --- |
| `planner` | The `soiree` server and organiser web interface (`plan.example.test`). |
| `public invite service` | The stateless `soiree-public-invite` frontend (`party.example.test`). |
| `check-in service` | The mobile scanner web interface and scoped check-in API (`check-in.example.test`). |
| `pass` | An individual entry credential issued for one attending guest. |
| `pass token` | The Ed25519-signed ASCII string encoded inside a pass. |
| `Aztec code` | The ISO/IEC 24778 2D barcode that carries one pass token. |
| `door device` | A smartphone or tablet paired to scan passes at the entrance. |
| `door session` | A time-limited, check-in-only HTTP session bound to one door device. |

## Goals and non-goals

### Goals

- Issue one verifiable pass for each attending guest when a household confirms attendance.
- Support screenshots, saved email images, and paper printouts at the venue entrance.
- Verify pass authenticity and event date windows locally on the door device.
- Detect duplicate scans and superseded passes online in PostgreSQL.
- Keep signing keys and database credentials out of the public invite service.
- Grant door staff check-in access without exposing budgets, sponsors, tasks, or planner notes.

### Non-goals

- Rotating short-lived tokens (such as TOTP or per-minute re-signed codes).
  Rotating codes fail on screenshots, printed emails, and offline phones.
- Secondary-market resale prevention or ticket DRM.
- Native iOS or Android apps.
- Third-party barcode APIs or external JavaScript CDNs.

## Design rationale

### Signatures versus replay checks

Public-key cryptography proves two properties offline:

1. The planner signed the pass token.
2. The current time falls inside the event validity window.

Public-key cryptography does not prove single-use status on its own.
Preventing duplicate entry requires shared state in PostgreSQL.
This design combines both mechanisms:

- Local Ed25519 verification rejects forged or wrong-date codes immediately, even without network coverage.
- Online check-in writes to PostgreSQL and detects duplicate scans, revoked passes, and stale pass versions.

### Why Aztec over QR

Aztec Code (ISO/IEC 24778) fits event passes better than QR Code (ISO/IEC 18004):

- Aztec places one bullseye finder in the center and requires no 4-module quiet zone.
- Tight margins fit narrow confirmation emails, mobile receipts, and printed cards.
- Reed-Solomon error correction is tunable and tolerates cracked screens or dim lighting.
- Rail tickets (UIC 918.3) and mobile boarding passes (IATA) follow the same convention.

QR holds more data at maximum size (~2,953 bytes versus ~1,914 bytes for Aztec).
That limit does not affect Soiree because one signed pass token is roughly 150 to 190 bytes.
Stock phone cameras also scan QR more consistently than Aztec.
That trade-off is acceptable here because only the check-in service scans passes.

## Trust boundaries and architecture

```text
Guest browser
  -> public invite service (party.example.test) [stateless, no signing key, no DB]
       -> soiree private API (:8081, bearer token)
            -> signs pass token with Ed25519 private key
            -> stores pass state in PostgreSQL

Door device browser
  -> check-in service (check-in.example.test) [public key only, scoped door session]
       -> verifies Ed25519 signature locally via SubtleCrypto
       -> posts scan to scoped check-in API
            -> updates PostgreSQL and broadcasts SSE event to planner and door devices

Organiser browser
  -> planner (plan.example.test) [full session auth]
       -> creates or revokes door pairing tokens
       -> views live arrival counts and overrides check-in state
```

### Key ownership

- `soiree` owns the Ed25519 private signing key (`SOIREE_PASS_SIGNING_KEY`).
- `soiree-public-invite` never receives the private key.
  It renders Aztec codes from signed pass tokens returned by `soiree:8081`.
- The check-in service receives only the public verifying key set.
  A compromised public edge pod or door device cannot forge passes.

### Hosting options for `check-in.example.test`

Two deployment shapes are viable.
Pick one before implementation starts.

#### Option A: Scoped surface inside `soiree` (recommended for simplicity)

- Route `check-in.example.test` to `soiree` on a dedicated listener or strict host-matched router.
- Expose only `/checkin/*` and check-in static assets on `check-in.example.test`.
- Block all `/api/v1/*` planner routes on the check-in host in both middleware and ingress rules.
- Authenticate door devices with scoped door session cookies, not planner passkeys.
  Planner passkeys bind to `SOIREE_BASE_URL` (`plan.example.test`) and stay isolated.
- Benefit: reuses SSE broadcasting, PostgreSQL access, and single-binary deployment.

#### Option B: Separate stateless edge service

- Deploy a small Rust edge service mirroring `soiree-public-invite`.
- Talk to `soiree:8081` over a separate ClusterIP token and dedicated Cilium `NetworkPolicy`.
- Benefit: matches the strict public edge isolation model.
- Cost: adds a third repository, container image, release pipeline, and deployment manifest set.

## Cryptographic pass token format

### Wire encoding

Encode every pass token as printable ASCII with URL-safe Base64 without padding:

```text
SW1.<base64url(payload_json)>.<base64url(ed25519_signature)>
```

- `SW1` is the versioned format prefix.
- The Ed25519 signature covers the exact ASCII bytes of `SW1.<base64url(payload_json)>`.
- Printable ASCII avoids binary decoding mismatches across browsers.
  Native `BarcodeDetector` on Android Chrome returns a string (`rawValue`), not raw bytes.

### Payload claims

Issue one pass per attending guest so each scan maps cleanly to one person.
Keep the JSON payload compact so the Aztec symbol stays low-density and fast to scan:

```json
{
  "v": 1,
  "kid": "k1",
  "pid": "0194b1e8-4f21-7a80-b123-456789abcdef",
  "ver": 1,
  "name": "Anna de Vries",
  "seg": ["ceremony", "lunch"],
  "nbf": 1782000000,
  "exp": 1782129600
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `v` | integer | Payload schema version (`1`). |
| `kid` | string | Active Ed25519 signing key identifier. |
| `pid` | string | Unique pass UUID stored in `invite_passes.id`. |
| `ver` | integer | Monotonic pass version; increments on RSVP edit or reissue. |
| `name` | string | Attending guest display name for offline entrance confirmation. |
| `seg` | array | Invited event segments for this guest. |
| `nbf` | integer | Unix timestamp when the pass becomes valid. |
| `exp` | integer | Unix timestamp when the pass expires. |

### Minimal PII rule

Anyone with a generic Aztec reader can Base64-decode the payload on a printed pass.
Never place email addresses, dietary notes, or free-text guest messages inside the pass token.
The server returns dietary notes and full household details only to an authenticated door session.

### Validity window and key rotation

- Compute `nbf` and `exp` from `public_invite_settings.event_date` and `event_end_date`.
- Apply a configurable grace margin (`SOIREE_PASS_WINDOW_MARGIN_HOURS`, default `12`).
- If `event_date` is unset, do not issue passes and keep the pass UI hidden.
- Support an optional previous public key alongside the active key (`kid`) for zero-downtime key rotation.

### Human-readable fallback code

Display a short fallback code beside the Aztec code (for example `SW-7K4M`).
Door staff type this code or search by guest name if a phone battery dies or a screen cracks.

## Database schema plan (`migrations/0018_checkin.sql`)

Keep `users.role` limited to `admin`, `editor`, and `viewer`.
Venue helpers use short-lived door sessions instead of planner accounts.

### `invite_passes`

Stores current pass state for each individual attending guest (one pass per person):

- `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- `household_id uuid NOT NULL REFERENCES invite_households(id) ON DELETE CASCADE`
- `guest_id uuid NOT NULL UNIQUE REFERENCES invite_guests(id) ON DELETE CASCADE`
- `pass_version integer NOT NULL DEFAULT 1 CHECK (pass_version >= 1)`
- `short_code text NOT NULL UNIQUE`
- `checked_in_at timestamptz`
- `reentry_count integer NOT NULL DEFAULT 0 CHECK (reentry_count >= 0)`
- `revoked_at timestamptz`
- `created_at timestamptz NOT NULL DEFAULT now()`
- `updated_at timestamptz NOT NULL DEFAULT now()`

### `checkin_events`

Append-only audit trail for entrance actions and idempotent offline sync:

- `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- `pass_id uuid NOT NULL REFERENCES invite_passes(id) ON DELETE CASCADE`
- `door_session_id uuid REFERENCES door_sessions(id) ON DELETE SET NULL`
- `actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL`
- `client_scan_id uuid UNIQUE` (prevents duplicate writes when an offline queue replays)
- `action text NOT NULL CHECK (action IN ('admit', 'reentry', 'undo', 'reject_stale', 'reject_revoked'))`
- `note text NOT NULL DEFAULT ''`
- `created_at timestamptz NOT NULL DEFAULT now()`

### `door_pairing_tokens` and `door_sessions`

Follow existing Soiree credential hygiene by storing only salted or SHA-256 hashes:

- `door_pairing_tokens`: `id`, `label`, `token_hash` (`bytea`, unique), `expires_at`, `consumed_at`, `created_by`, `created_at`.
- `door_sessions`: `id`, `label`, `token_hash` (`bytea`, unique), `expires_at`, `revoked_at`, `last_seen_at`, `created_by`, `created_at`.

## API contracts

### Private internal API (`soiree:8081`, `/internal/v1/*`)

Extend existing household RSVP responses when `SOIREE_PASS_SIGNING_KEY` and `event_date` are configured:

- `POST /internal/v1/rsvp` returns one pass entry in `passes` for each attending guest in the household.
- `POST /internal/v1/session/me` returns all active signed passes for the authenticated household.
- `PUT /internal/v1/session/rsvp` issues passes for newly attending guests, increments `pass_version` on edits, and returns active passes.
- When a guest changes from `attending` to `declined`, `soiree` sets `revoked_at` on that guest pass.

Each item in `passes` contains:

```json
{
  "passId": "0194b1e8-4f21-7a80-b123-456789abcdef",
  "guestId": "0194b1e8-4f21-7a80-b123-000000000001",
  "passVersion": 1,
  "shortCode": "SW-7K4M",
  "guestName": "Anna de Vries",
  "segments": ["ceremony", "lunch"],
  "token": "SW1.<payload>.<signature>"
}
```

### Organiser planner API (`plan.example.test`, `/api/v1/*`)

Guarded by standard planner session authentication and `RequireWrite` on mutations:

- `GET /api/v1/checkin/summary` returns expected attending guests, admitted guests, and active door sessions.
- `GET /api/v1/checkin/passes` lists individual guest pass statuses and arrival timestamps.
- `POST /api/v1/checkin/door-tokens` creates a one-time pairing link valid for a bounded duration (default 24 hours).
- `GET /api/v1/checkin/door-sessions` lists active and revoked door devices.
- `DELETE /api/v1/checkin/door-sessions/{id}` revokes one door device immediately.
- `POST /api/v1/checkin/passes/{id}/reissue` increments `pass_version` and invalidates earlier versions.
- Existing SSE streams emit lightweight `checkin.updated` events so `plan.example.test` updates live.

### Check-in surface API (`check-in.example.test`, `/checkin/v1/*`)

Every route sets `Cache-Control: no-store`.
All routes except `/checkin/v1/pair` require a valid door session cookie (`soiree_door_session`).

- `POST /checkin/v1/pair` exchanges a one-time pairing token for an `HttpOnly`, `SameSite=Strict`, `Secure` door session cookie.
- `GET /checkin/v1/bootstrap` returns the Ed25519 public key set, event title, validity window, and device label.
- `POST /checkin/v1/scan` accepts `{ token, clientScanId, override }` and verifies signature, version, revocation, and prior entry atomically.
- `GET /checkin/v1/search?q=` searches attending guests, households, and fallback short codes for manual check-in.
- `POST /checkin/v1/manual` admits a guest by pass ID without a camera scan.
- `POST /checkin/v1/undo` reverses an accidental check-in and records an `undo` event.
- `GET /checkin/v1/events` streams live arrival updates to keep multiple door devices synchronized.

## Pass rendering and email delivery (`soiree-public-invite`)

`soiree-public-invite` generates all Aztec graphics locally with zero external network calls:

- Pick one pure-Rust Aztec encoder compatible with `#![forbid(unsafe_code)]` and `cargo deny`:
  - `rxing` with granular `encoders` and `aztec` features (also provides a decoder for round-trip unit tests).
  - `barcodes` (`no_std`, zero dependencies, `barcodes::twod::aztec`, SVG and optional PNG).
  - `bwipp-rs` (`#![forbid(unsafe_code)]`, SVG and PNG output).
- Render one pass card per attending guest on the RSVP confirmation screen using inline SVG Aztec codes.
- Render the same per-guest passes inside the OTP-authenticated RSVP edit view so guests recover lost emails easily.
- Attach one Base64 PNG per attending guest to Resend confirmation and update emails.
  Use a unique `content_id` per guest (for example `event-pass-<passId>`) and reference it with `<img src="cid:event-pass-<passId>">`.
- Include clear plain-text instructions telling guests to save a screenshot or keep the email offline.

### Visual style: classic first-class rail ticket

Design every email pass and web pass card after European first-class railway print (Wagons-Lits / UIC 918.3).
See the self-contained HTML mockup in [assets/rail-ticket-mockup.html](assets/rail-ticket-mockup.html) for exact proportions and print layout.

```text
+-------------------------------------------------+ : +-----------------------+
| BILLET D'ENTREE · FIRST CLASS            +---+  | : | INSPECTION       +--+ |
| THE CELEBRATION                          | 1 |  | : | CONTROL STUB     | 1| |
| Personal Event Pass · Valid Single Entry +---+  | : |                  +--+ |
+=================================================+ : +=======================+
| PASSENGER                                       | : |                       |
| Anna de Vries                       [ADMIT ONE] | : |   +---------------+   |
+----------------------------+--------------------+ : |   |               |   |
| VENUE                      | VALID FOR          | : |   |  AZTEC CODE   |   |
| Main Station Hall          | Ceremony & Lunch   | : |   |  (raw white   |   |
+-----------+-------+--------+--------------------+ : |   |   39x39 mm)   |   |
| DATE      | DOORS | START  | VALIDITY           | : |   |               |   |
| 12 SEP 26 | 13:30 | 14:00  | SINGLE USE         | : |   +---------------+   |
+-------------------------------------------------+ : +-----------------------+
| Nº SW-7K4M VER 01   Non-transferable            | : | SW-7K4M  ISO 24778    |
+-------------------------------------------------+ : +-----------------------+
                 69% main coupon                  perf        31% stub
```

#### Palette and letterpress structure

- Card stock background: flat warm archival cream (`#F6F1E5`) on the coupon and deeper cream (`#EFE8D8`) on the stub.
- Primary ink and heavy outer frame: deep railway navy (`#142238`) with a brass inner hairline (`#9C7B42`).
- Serial number stamp: deep crimson (`#8B2232`) in monospace (`Nº SW-7K4M`).
- Proportions: `190 mm x 86 mm` horizontal ticket split into a 69% main coupon and 31% perforated stub.
- Masthead and class block: left-aligned event title paired with a solid navy `1 CLASS` square badge.
- Compartmentalized grid: left-aligned hairline-ruled boxes for passenger, venue, invited segments, date, times, and single-use status.
- Aligned rules: lock header and footer horizontal rules to identical heights across the vertical dashed perforation.
- Barcode pad: `39 x 39 mm` clean white square holding the raw black-on-white Aztec symbol (`61x61` modules, 23% EC).
- Typography: editorial serif for titles and names, crisp sans for micro-labels, and monospace for times and serials.

#### Visual restraint and CSP rules

- Avoid camera-reticle corner brackets, diagonal hatches, nested barcode placeholder boxes, and CSS dot grids.
- Avoid baroque floral filigree, flight-card arrows, thin-stroke clip-art train dividers, and raster textures.
- Use real event and guest fields only (`title`, `edition_label`, `guestName`, `date_display`, `venue_name`, `segments`, `shortCode`).
- Never hardcode gendered or wedding-only boilerplate labels (such as "Bride & Groom").
- Production templates must use zero third-party CDNs (no Tailwind CDN and no Google Fonts).
  Use self-hosted CSS and system serif/monospace font stacks (or self-hosted WOFF2 subsets).

#### Email, mobile, and A4 print behavior

- Stack one full rail ticket per attending guest inside multi-guest household confirmation emails.
- Translate the ruled compartment grid directly into table-based inline CSS for reliable offline rendering in email clients.
- Collapse the two columns vertically under 720 px so the Aztec code stays large on phones.
- Support A4 portrait printing (`@page { size: A4 portrait; margin: 12mm; }`) with corner trim crop marks.
- Include an optional ruled "Timetable & Arrival" slip below a dotted fold guide (schedule, venue address, check-in note).

## Door scanner client (`check-in.example.test`)

### Camera capture and Aztec decoding

- Open the rear camera with `navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })`.
- Native `BarcodeDetector` is disabled by default on Safari iOS and absent in Firefox.
- Default recommendation: self-host the `barcode-detector` ponyfill (`zxing-wasm`) under `'self'`.
  Configure `prepareZXingModule` to load the vendored `.wasm` asset locally with `Content-Type: application/wasm`.
- Pure-JS alternative: `@zxing/browser` avoids WebAssembly in CSP, but is in maintenance mode and decodes glare more slowly.

### Local signature verification

- Verify Ed25519 signatures locally with Web Crypto `SubtleCrypto`.
  Chrome 137+, Firefox 129+, and Safari 17.0+ support `Ed25519` natively.
- Cache the bootstrapped public key set in the browser.
  Forged or malformed codes fail in under 1 ms before any network request.

### Entrance UX states

Display full-screen color-coded status cards with audio or haptic feedback:

- **Green (Admitted):** valid signature, current version, first entry.
  Shows guest name, household label, segments, dietary summary from server, and an Undo button.
- **Amber (Warning):** valid signature, but requires door-staff confirmation.
  Covers already-admitted passes (showing prior check-in time and device), superseded pass versions, and offline mode.
- **Red (Rejected):** invalid signature, unknown key ID, outside `nbf`/`exp` window, or revoked pass.

### Offline fallback behavior

- Cache the check-in app shell and public key set with a Service Worker.
- When `POST /checkin/v1/scan` cannot reach the server:
  - Still run local Ed25519 and `nbf`/`exp` verification.
  - Check local `IndexedDB` scan history on that door device for duplicates.
  - Store the pending check-in with a UUID `clientScanId` and show an explicit offline badge.
- Flush queued scans automatically when connectivity returns.
  The server deduplicates replays by `clientScanId` and reports any cross-device conflicts.

## Deployment, headers, and security controls

### Configuration

- `SOIREE_PASS_SIGNING_KEY`: 32-byte Ed25519 seed (Base64url, stored in SOPS or cluster secret).
  When unset, pass issuance stays disabled.
- `SOIREE_PASS_PREVIOUS_PUBLIC_KEY`: optional previous public key during rotation.
- `SOIREE_PASS_WINDOW_MARGIN_HOURS`: optional validity window padding (default `12`).
- `SOIREE_CHECKIN_BASE_URL`: optional check-in origin (`https://check-in.example.test`) for generating door pairing links.

### Browser security headers (`check-in.example.test`)

Keep strict security headers on every host and scope camera or WASM allowances only to `check-in.example.test`:

- `Permissions-Policy: camera=(self), microphone=(), geolocation=()`
- `media-src 'self' blob:` for the `<video>` camera feed.
- If using `zxing-wasm`, add `'wasm-unsafe-eval'` to `script-src` and `worker-src 'self' blob:` on `check-in.example.test` only.
  `'wasm-unsafe-eval'` permits WebAssembly compilation and does not permit JavaScript `eval()`.
- Keep `plan.example.test` and `party.example.test` on plain `script-src 'self'`.

### Ingress, rate limiting, and audit logging

- Create DNS records for `check-in.example.test` before applying the IngressRoute so ACME issuance succeeds cleanly.
- Apply strict per-IP rate limiting and fail2ban to `POST /checkin/v1/pair`.
- Do not attach aggressive login fail2ban rules to `POST /checkin/v1/scan`.
  Rapid door scanning over one venue NAT must never trigger an IP ban.
- Redact raw `pass` tokens and `door_pairing_tokens` from `change_log` diffs and structured logs.

## Open decisions before implementation

Pass granularity is decided: issue one Aztec pass per attending guest, styled as a classic first-class rail ticket.

Resolve these two remaining choices before writing code:

1. **Check-in hosting topology:** Option A (scoped host/path inside `soiree`) versus Option B (separate stateless Rust edge pod).
2. **Browser decoder CSP trade-off:** self-hosted `zxing-wasm` (`'wasm-unsafe-eval'` on check-in host only) versus pure-JS `@zxing/browser` under plain `script-src 'self'`.

## Phased implementation roadmap

1. **Phase 1 (`soiree` core):** Add migration `0018_checkin.sql`, Ed25519 signing/verification package, pass issuance on `:8081`, and Go unit tests.
2. **Phase 2 (`soiree-public-invite`):** Add pure-Rust Aztec rendering, receipt pass cards, Resend CID attachments, and round-trip decode tests.
3. **Phase 3 (`soiree` check-in API):** Add door pairing auth, `/checkin/v1/*` endpoints, SSE updates, and the planner arrival view.
4. **Phase 4 (scanner UI and E2E):** Build the mobile scanner, local verification, offline `IndexedDB` queue, manual search, and Playwright tests.
5. **Phase 5 (deployment and rehearsal):** Add GitOps manifests, DNS, and Traefik middleware.
   Rehearse door scanning on iOS Safari and Android Chrome.
