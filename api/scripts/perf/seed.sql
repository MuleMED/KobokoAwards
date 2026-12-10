-- Synthetic voting data for query measurements. Run ONLY against a throwaway database:
--   createdb kea_perf && (cd api && for f in migrations/*.sql; do psql -q -d kea_perf -f $f; done)
--   psql -d kea_perf -v votes=3000000 -v voters=500000 -f scripts/perf/seed.sql
-- 1 vote page, 20 categories x 8 nominees, :voters voters, :votes votes spread over ~16 hours.
\set ON_ERROR_STOP on
INSERT INTO editions (name, slug, year, voting_state, voting_opens_at_utc) VALUES ('Perf', 'perf', 2026, 'open', now() - interval '2 days');
INSERT INTO categories (edition_id, name, display_order) SELECT id, 'Category ' || g, g FROM editions, generate_series(1, 20) g;
INSERT INTO nominees (category_id, name, display_order) SELECT c.id, 'Nominee ' || g, g FROM categories c, generate_series(1, 8) g;
INSERT INTO voters (google_sub, email, email_verified) SELECT 'perf-' || g, 'voter' || g || '@example.test', true FROM generate_series(1, :voters) g;
CREATE TEMP TABLE n AS SELECT row_number() OVER (ORDER BY id) AS rn, id, category_id FROM nominees;
CREATE TEMP TABLE vv AS SELECT row_number() OVER (ORDER BY id) AS rn, id FROM voters;
-- Each (voter, category) pair gets one vote, so the data obeys the voting rules.
INSERT INTO votes (voter_id, category_id, nominee_id, cast_at)
SELECT vv.id, n.category_id, n.id, now() - ((g % 960) * interval '1 minute')
FROM generate_series(0, :votes - 1) g
JOIN n ON n.rn = 1 + ((g / :voters) % 20) * 8 + (g * 7 % 8)
JOIN vv ON vv.rn = 1 + g % :voters;
ANALYZE;
SELECT (SELECT count(*) FROM votes) AS votes, (SELECT count(*) FROM voters) AS voters;
