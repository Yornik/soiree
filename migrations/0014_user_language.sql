-- Preferred language for account mail, deadline digests and push notifications.
--
-- NULL means no per-person override: fall back to the deployment's
-- SOIREE_LOCALE. Existing accounts start NULL so an upgrade leaves every
-- deployment's behaviour unchanged until somebody chooses otherwise.
--
-- The interface itself still follows the reader's browser and the flag
-- switcher; this column is for the messages the server sends when no browser
-- is in the room (or before one has answered).
ALTER TABLE users
  ADD COLUMN language text
    CHECK (language IS NULL OR language IN ('en', 'nl', 'id'));
