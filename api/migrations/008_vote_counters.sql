-- Counts kept up to date as votes are written, so live results and admin reports never scan every vote.
-- The votes table stays the record: every number here can be rebuilt from it (vote_counters_rebuild()).
-- Triggers keep them in the same transaction as the vote, so a count can never get ahead of, or lose,
-- a committed vote, whatever code path wrote it.

-- Valid votes per nominee, spread over 16 slots so that simultaneous votes for one nominee do not queue
-- on one row lock. The count is the sum of the slots (a slot may go negative after invalidations).
CREATE TABLE vote_counts (
  nominee_id uuid     NOT NULL REFERENCES nominees (id) ON DELETE CASCADE,
  slot       smallint NOT NULL,
  votes      bigint   NOT NULL DEFAULT 0,
  PRIMARY KEY (nominee_id, slot)
);

-- One row per vote page and voter: the admin voters list and the count of distinct voters.
CREATE TABLE edition_voters (
  edition_id    uuid        NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
  voter_id      uuid        NOT NULL REFERENCES voters (id) ON DELETE CASCADE,
  votes         int         NOT NULL DEFAULT 0,  -- valid votes
  first_vote_at timestamptz NOT NULL,
  last_vote_at  timestamptz NOT NULL,
  PRIMARY KEY (edition_id, voter_id)
);
CREATE INDEX edition_voters_recent ON edition_voters (edition_id, last_vote_at DESC, voter_id);

-- Valid votes per vote page per hour (dashboard chart), slotted like vote_counts.
CREATE TABLE vote_hourly (
  edition_id uuid        NOT NULL REFERENCES editions (id) ON DELETE CASCADE,
  hour       timestamptz NOT NULL,
  slot       smallint    NOT NULL,
  votes      bigint      NOT NULL DEFAULT 0,
  PRIMARY KEY (edition_id, hour, slot)
);

CREATE FUNCTION vote_counters_apply(nominee uuid, category uuid, voter uuid, cast_at timestamptz, delta int) RETURNS void
  LANGUAGE plpgsql AS $$
DECLARE
  edition uuid;
  pick smallint := floor(random() * 16)::smallint;
BEGIN
  SELECT c.edition_id INTO edition FROM categories c WHERE c.id = category;
  INSERT INTO vote_counts (nominee_id, slot, votes) VALUES (nominee, pick, delta)
    ON CONFLICT (nominee_id, slot) DO UPDATE SET votes = vote_counts.votes + delta;
  INSERT INTO vote_hourly (edition_id, hour, slot, votes) VALUES (edition, date_trunc('hour', cast_at), pick, delta)
    ON CONFLICT (edition_id, hour, slot) DO UPDATE SET votes = vote_hourly.votes + delta;
  INSERT INTO edition_voters (edition_id, voter_id, votes, first_vote_at, last_vote_at)
    VALUES (edition, voter, delta, cast_at, cast_at)
    ON CONFLICT (edition_id, voter_id) DO UPDATE SET votes = edition_voters.votes + delta,
      first_vote_at = least(edition_voters.first_vote_at, EXCLUDED.first_vote_at),
      last_vote_at = greatest(edition_voters.last_vote_at, EXCLUDED.last_vote_at);
END $$;

CREATE FUNCTION votes_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.invalidated_at IS NULL THEN
    PERFORM vote_counters_apply(NEW.nominee_id, NEW.category_id, NEW.voter_id, NEW.cast_at, 1);
  ELSIF TG_OP = 'UPDATE' AND OLD.invalidated_at IS NULL AND NEW.invalidated_at IS NOT NULL THEN
    PERFORM vote_counters_apply(OLD.nominee_id, OLD.category_id, OLD.voter_id, OLD.cast_at, -1);
  ELSIF TG_OP = 'DELETE' AND OLD.invalidated_at IS NULL THEN
    PERFORM vote_counters_apply(OLD.nominee_id, OLD.category_id, OLD.voter_id, OLD.cast_at, -1);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER votes_count AFTER INSERT OR UPDATE OR DELETE ON votes FOR EACH ROW EXECUTE FUNCTION votes_count();

-- Rebuilds every counter from the votes table (repair, and the reconciliation check in the tests).
CREATE FUNCTION vote_counters_rebuild() RETURNS void LANGUAGE sql AS $$
  TRUNCATE vote_counts, vote_hourly, edition_voters;
  INSERT INTO vote_counts (nominee_id, slot, votes)
    SELECT nominee_id, 0, count(*) FROM votes WHERE invalidated_at IS NULL GROUP BY nominee_id;
  INSERT INTO vote_hourly (edition_id, hour, slot, votes)
    SELECT c.edition_id, date_trunc('hour', v.cast_at), 0, count(*)
    FROM votes v JOIN categories c ON c.id = v.category_id WHERE v.invalidated_at IS NULL GROUP BY 1, 2;
  INSERT INTO edition_voters (edition_id, voter_id, votes, first_vote_at, last_vote_at)
    SELECT c.edition_id, v.voter_id, count(*) FILTER (WHERE v.invalidated_at IS NULL), min(v.cast_at), max(v.cast_at)
    FROM votes v JOIN categories c ON c.id = v.category_id GROUP BY 1, 2;
$$;
SELECT vote_counters_rebuild();

-- Admin voter search by the start of an email address.
CREATE INDEX voters_email_prefix ON voters (email text_pattern_ops);
