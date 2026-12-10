-- Voting integrity: the voting window, vote retention, withdrawn nominees, idempotency checks, audit detail.

-- 1. Votes are accepted only between the opening and closing times, whatever the stored state says.
CREATE FUNCTION edition_state(state text, opens_at timestamptz, closes_at timestamptz) RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN state = 'open' AND closes_at IS NOT NULL AND closes_at <= now() THEN 'closed'
    WHEN state = 'open' AND opens_at IS NOT NULL AND opens_at > now() THEN 'scheduled'
    ELSE state END $$;
DROP FUNCTION edition_state(text, timestamptz);

-- 2. A vote is never deleted as a side effect. Removing a voter, category or nominee that has votes is
--    refused by the database; a bad vote is invalidated (kept, with who, when and why) instead.
ALTER TABLE votes
  DROP CONSTRAINT votes_voter_id_fkey,
  DROP CONSTRAINT votes_category_id_fkey,
  DROP CONSTRAINT votes_nominee_id_fkey,
  ADD CONSTRAINT votes_voter_id_fkey    FOREIGN KEY (voter_id)    REFERENCES voters (id)     ON DELETE RESTRICT,
  ADD CONSTRAINT votes_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE RESTRICT,
  ADD CONSTRAINT votes_nominee_id_fkey  FOREIGN KEY (nominee_id)  REFERENCES nominees (id)   ON DELETE RESTRICT,
  ADD COLUMN invalidated_at      timestamptz,
  ADD COLUMN invalidated_by      uuid,
  ADD COLUMN invalidation_reason text,
  ADD CONSTRAINT votes_invalidation_complete CHECK (
    (invalidated_at IS NULL AND invalidation_reason IS NULL) OR
    (invalidated_at IS NOT NULL AND length(trim(invalidation_reason)) >= 5));

-- The 24-hour check and the counts read valid votes only.
DROP INDEX votes_voter_category;
CREATE INDEX votes_valid_voter_category ON votes (voter_id, category_id, cast_at DESC) WHERE invalidated_at IS NULL;

-- A recorded vote cannot be edited, only invalidated once (and the invalidation cannot be undone silently).
CREATE FUNCTION votes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.voter_id <> OLD.voter_id OR NEW.category_id <> OLD.category_id OR NEW.nominee_id <> OLD.nominee_id
     OR NEW.cast_at <> OLD.cast_at OR OLD.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'votes are append-only: only a valid vote can be invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER votes_guard BEFORE UPDATE ON votes FOR EACH ROW EXECUTE FUNCTION votes_guard();

-- 3. A nominee who leaves mid-vote is withdrawn: hidden from voting and the public, their votes kept.
ALTER TABLE nominees ADD COLUMN withdrawn boolean NOT NULL DEFAULT false;

-- 4. An idempotency key belongs to one request: replaying it with a different vote is refused.
ALTER TABLE vote_idempotency ADD COLUMN request_hash text;

-- 5. Audit entries carry structured detail (counts, reasons) and where the request came from.
ALTER TABLE audit_log ADD COLUMN detail jsonb, ADD COLUMN ip text;
