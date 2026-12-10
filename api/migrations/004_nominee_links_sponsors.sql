-- Nominee profile links: one web address per platform, e.g. {"youtube": "https://…", "spotify": "https://…"}.
ALTER TABLE nominees ADD COLUMN IF NOT EXISTS links jsonb NOT NULL DEFAULT '{}';

-- A sponsor no longer needs a vote page. Linked to one, it appears on that page's scrolling board;
-- deleting the vote page "only" keeps the sponsor (unlinked) instead of deleting it.
ALTER TABLE sponsors ALTER COLUMN edition_id DROP NOT NULL;
ALTER TABLE sponsors DROP CONSTRAINT IF EXISTS sponsors_edition_id_fkey;
ALTER TABLE sponsors ADD CONSTRAINT sponsors_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES editions (id) ON DELETE SET NULL;
