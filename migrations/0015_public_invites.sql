-- Public invitation content, guest households, RSVPs, email OTP challenges,
-- and guest sessions served to a stateless public invite frontend over the
-- private internal listener.
--
-- Everything lives in the planner database so organisers edit event copy,
-- schedule, FAQs, and households in one place and the public frontend holds no
-- database credentials of its own.

-- Singleton editorial settings for the public invitation.
-- Mirrors `settings`: `id boolean PRIMARY KEY DEFAULT true CHECK (id)` keeps
-- the table at one row without a sequence or sentinel UUID.
CREATE TABLE public_invite_settings (
  id               boolean     PRIMARY KEY DEFAULT true CHECK (id),
  title            text        NOT NULL DEFAULT 'The Celebration',
  edition_label    text        NOT NULL DEFAULT 'INVITATION · EDITION I',
  subtitle         text        NOT NULL DEFAULT '',
  story            text        NOT NULL DEFAULT '',
  event_date       text        NOT NULL DEFAULT '',
  event_end_date   text        NOT NULL DEFAULT '',
  date_display     text        NOT NULL DEFAULT 'Date to be announced',
  rsvp_deadline    text        NOT NULL DEFAULT '',
  venue_name       text        NOT NULL DEFAULT '',
  venue_address    text        NOT NULL DEFAULT '',
  venue_city       text        NOT NULL DEFAULT '',
  venue_notes      text        NOT NULL DEFAULT '',
  dress_code       text        NOT NULL DEFAULT '',
  gift_note        text        NOT NULL DEFAULT '',
  contact_email    text        NOT NULL DEFAULT '',
  default_language text        NOT NULL DEFAULT 'en'
                               CHECK (default_language IN ('en', 'nl', 'id')),
  revision         bigint      NOT NULL DEFAULT 1,
  updated_by       uuid        REFERENCES users(id) ON DELETE SET NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public_invite_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- Ordered schedule items displayed on the public invitation.
CREATE TABLE public_schedule_items (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  position    integer     NOT NULL DEFAULT 0,
  time_label  text        NOT NULL DEFAULT '',
  title       text        NOT NULL CHECK (title <> ''),
  description text        NOT NULL DEFAULT '',
  location    text        NOT NULL DEFAULT '',
  revision    bigint      NOT NULL DEFAULT 1,
  updated_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX public_schedule_items_pos_idx ON public_schedule_items (position, id);

-- Ordered FAQ items displayed on the public invitation.
CREATE TABLE public_faq_items (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  position   integer     NOT NULL DEFAULT 0,
  question   text        NOT NULL CHECK (question <> ''),
  answer     text        NOT NULL CHECK (answer <> ''),
  revision   bigint      NOT NULL DEFAULT 1,
  updated_by uuid        REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX public_faq_items_pos_idx ON public_faq_items (position, id);

-- Invited households and their RSVP state.
--
-- `invite_code` is a short human-readable code (uppercased) printed on cards;
-- `invite_token` is an opaque random token carried in direct URLs (`?t=...`).
-- `email` is stored trimmed and lowercased; non-empty addresses are unique so
-- email OTP login always resolves unambiguously to one household.
CREATE TABLE invite_households (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  label            text        NOT NULL CHECK (label <> ''),
  invite_code      text        NOT NULL UNIQUE CHECK (invite_code <> ''),
  invite_token     text        NOT NULL UNIQUE CHECK (invite_token <> ''),
  greeting         text        NOT NULL DEFAULT '',
  email            text        NOT NULL DEFAULT '',
  language         text        NOT NULL DEFAULT 'en'
                               CHECK (language IN ('en', 'nl', 'id')),
  max_guests       integer     NOT NULL DEFAULT 2
                               CHECK (max_guests >= 1 AND max_guests <= 20),
  invited_segments jsonb       NOT NULL DEFAULT '[]'::jsonb
                               CHECK (jsonb_typeof(invited_segments) = 'array'),
  song_request     text        NOT NULL DEFAULT '',
  message          text        NOT NULL DEFAULT '',
  responded_at     timestamptz,
  revision         bigint      NOT NULL DEFAULT 1,
  updated_by       uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX invite_households_email_uniq_idx
  ON invite_households (lower(email))
  WHERE email <> '';

-- Individual guests within a household.
CREATE TABLE invite_guests (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid        NOT NULL REFERENCES invite_households(id) ON DELETE CASCADE,
  position      integer     NOT NULL DEFAULT 0,
  name          text        NOT NULL CHECK (name <> ''),
  status        text        NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'attending', 'declined')),
  dietary_tags  jsonb       NOT NULL DEFAULT '[]'::jsonb
                            CHECK (jsonb_typeof(dietary_tags) = 'array'),
  dietary_notes text        NOT NULL DEFAULT '',
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invite_guests_household_idx ON invite_guests (household_id, position, id);

-- One-time 6-digit email verification codes for editing an RSVP.
-- Only the salted SHA-256 hash is stored; raw codes are never persisted.
CREATE TABLE invite_otp_challenges (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES invite_households(id) ON DELETE CASCADE,
  email        text        NOT NULL CHECK (email <> ''),
  code_salt    bytea       NOT NULL,
  code_hash    bytea       NOT NULL,
  attempts     integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invite_otp_challenges_email_idx
  ON invite_otp_challenges (email, created_at DESC);
CREATE INDEX invite_otp_challenges_household_idx
  ON invite_otp_challenges (household_id, created_at DESC);
CREATE INDEX invite_otp_challenges_expires_idx
  ON invite_otp_challenges (expires_at);

-- Guest editing sessions issued after verifying an email OTP.
-- Only the SHA-256 hash of the cookie token is stored.
CREATE TABLE invite_guest_sessions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid        NOT NULL REFERENCES invite_households(id) ON DELETE CASCADE,
  token_hash   bytea       NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invite_guest_sessions_household_idx ON invite_guest_sessions (household_id);
CREATE INDEX invite_guest_sessions_expires_idx ON invite_guest_sessions (expires_at);
