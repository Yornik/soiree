-- Record when an organiser last sent a household invitation email.
ALTER TABLE invite_households
  ADD COLUMN invite_sent_at timestamptz;
