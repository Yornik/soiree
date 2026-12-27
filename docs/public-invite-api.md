# Public Invitation API

Soiree stores public invitation copy, schedule entries, FAQ entries, guest households, RSVPs, OTP challenges, and guest sessions in PostgreSQL.

Two surfaces access this data:

1. The organiser planner serves `/api/v1/invite/*` and `/api/v1/households*` on `SOIREE_LISTEN_ADDR` behind normal session authentication.
2. An optional private listener serves `/internal/v1/*` on `SOIREE_INTERNAL_LISTEN_ADDR` for a stateless public frontend such as `soiree-public-invite`.

## Security boundary

The private listener runs only when you configure both `SOIREE_INTERNAL_LISTEN_ADDR` and `SOIREE_INTERNAL_TOKEN` in database mode. Partial configuration stops startup.

Apply these network and secret controls in production:

- Bind the private listener to a separate port (for example `:8081`) that differs from `SOIREE_LISTEN_ADDR` and `SOIREE_METRICS_ADDR`.
- Expose the private port on a `ClusterIP` Kubernetes Service only. Do not route the private port through a public ingress or load balancer.
- Restrict TCP traffic to the private port with a `NetworkPolicy` so only the public invite frontend pods reach it.
- Generate `SOIREE_INTERNAL_TOKEN` with at least 32 random bytes. The server validates the `Authorization: Bearer <token>` header in constant time.

The private listener grants access only to public invitation data, guest lookup, guest RSVPs, OTP verification, guest sessions, and aggregate counts. It does not expose planner budget items, sponsors, tasks, notes, attachments, or organiser accounts.

## Configuration

| Variable | Required | Description |
|---|---|---|
| `SOIREE_INTERNAL_LISTEN_ADDR` | Pair with token | TCP listen address for the private backend API (for example `:8081`). |
| `SOIREE_INTERNAL_TOKEN` | Pair with address | Shared bearer token with at least 16 characters. |
| `SOIREE_INVITE_BASE_URL` | Optional | Public guest invitation origin (for example `https://party.example.test`). Enables guest household invitation emails when SMTP is configured. |
| `SOIREE_INVITE_SMTP_FROM` | Optional | Sender address for guest household invitation emails. Falls back to `SOIREE_SMTP_FROM` when unset. |

## Household invitation emails

When both SMTP and `SOIREE_INVITE_BASE_URL` are configured, organisers can send invitation emails directly from the Guests tab:

- Creating a household with `sendInvite: true` and an email address sends the invitation email immediately.
- Calling `POST /api/v1/households/{id}/invite` sends or resends the invitation email for an existing household.
- The server uses `SOIREE_INVITE_SMTP_FROM` as the sender address (falling back to `SOIREE_SMTP_FROM`) and builds personal links under `SOIREE_INVITE_BASE_URL/i/<inviteToken>`.
- After the SMTP relay accepts the email, the server stamps `inviteSentAt` on the household record.

## Private endpoints (`/internal/v1/*`)

Every route below requires `Authorization: Bearer <SOIREE_INTERNAL_TOKEN>` and returns `Cache-Control: no-store`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/internal/v1/event` | Return public invitation settings, ordered schedule, and ordered FAQ entries. |
| `GET` | `/internal/v1/invites/lookup` | Look up one household by `token` or `code` query parameter. |
| `POST` | `/internal/v1/rsvp` | Submit an initial guest RSVP for an unresponded household. |
| `POST` | `/internal/v1/otp/issue` | Issue a salted, hashed 6-digit OTP challenge for a registered household email. |
| `POST` | `/internal/v1/otp/verify` | Verify a 6-digit OTP challenge and return an opaque guest session token. |
| `GET` | `/internal/v1/guest-sessions/{token}` | Validate a guest session token and return the household record. |
| `PUT` | `/internal/v1/guest-sessions/{token}/rsvp` | Update the household RSVP using an active guest session token. |
| `DELETE` | `/internal/v1/guest-sessions/{token}` | Revoke a guest session token. |
| `GET` | `/internal/v1/summary` | Return aggregate household and guest attendance counts. |

## OTP and session rules

Guests do not hold passwords or passkeys. Guests edit a submitted RSVP through a 6-digit email OTP flow:

- Each OTP expires after 15 minutes and allows at most 5 verification attempts.
- The server limits OTP requests to 5 per email address in 15 minutes.
- The database stores only a salted SHA-256 hash of the OTP code and a SHA-256 hash of the guest session token.
- Each guest session expires after 2 hours and ends immediately on sign-out.
- Audit log entries attribute guest RSVP writes to the `guest` actor and redact `invite_token` values from diffs.
