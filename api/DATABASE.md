# KEA database

PostgreSQL 13+ (developed on 16). The schema is in `migrations/`, applied in name order when the API starts. A session advisory lock makes API instances that start together take turns, and migrations run without a statement timeout. Every migration runs in one transaction: it applies completely or not at all.

## The voting tables

| Table | What | Rules |
|---|---|---|
| `voters` | One row per Google account | `google_sub` is the identity (`NOT NULL UNIQUE`). Email is an attribute: indexed, not unique, never used to merge accounts. |
| `votes` | **The record.** One row per vote | Append-only: a trigger refuses any edit except a one-time invalidation, which needs a reason of at least 5 characters (CHECK). The foreign keys to voters, categories and nominees are `RESTRICT`, so nothing deletes a vote as a side effect. |
| `vote_idempotency` | (voter, key) → vote, plus a hash of the request | A replay returns the first vote; a different request under the same key is refused. |
| `vote_counts` | Valid votes per nominee, in 16 slots | **Derived.** The count is the sum of the slots. Slots spread simultaneous votes for one nominee over 16 rows. |
| `vote_hourly` | Valid votes per vote page per hour, in 16 slots | **Derived.** Feeds the dashboard chart. |
| `edition_voters` | One row per (vote page, voter): valid votes, first and last vote | **Derived.** Feeds the admin voter list and the voter count. |
| `oauth_states` | Pending Google sign-ins | Single use, deleted when read, expire after 10 minutes. |
| `audit_log` | Admin actions with `detail` (counts, reasons) and `ip` | Vote-affecting actions write their entry inside their own transaction. |

### How the derived tables stay right

The `votes_count` trigger updates all three derived tables in the **same transaction** as the vote: on insert (+1), invalidation (−1) and delete (−1). So a count can never include an uncommitted vote or miss a committed one, whichever code path wrote the vote.

`SELECT vote_counters_rebuild()` recomputes all three from `votes`. Use it if a derived table is ever doubted. `TestVoteCountersReconcile` checks after concurrent voting, invalidation and a rebuild that the derived tables equal a fresh count of `votes`.

What the triggers do **not** keep: a backdated `cast_at` written with triggers disabled (only the tests do this) leaves `vote_hourly` stale until a rebuild.

### The 24-hour rule

The eligibility check is `max(cast_at) FROM votes WHERE voter_id = ? AND category_id = ? AND invalidated_at IS NULL`. It is an index-only scan on the partial index `votes_valid_voter_category (voter_id, category_id, cast_at DESC) WHERE invalidated_at IS NULL`.

Correctness under concurrency does not come from an index or a constraint (none could express "24 hours"). It comes from `pg_advisory_xact_lock` on (voter, key) and then (voter, category), taken before the check inside the vote's transaction. See `castVote` in `voter.go`.

## Connection and time limits

Each pool connection gets these settings (`configurePool` in `main.go`):

| Setting | Default | Variable | Why |
|---|---|---|---|
| Pool size | 20 | `DB_MAX_CONNS` | Keep (instances × this) below the server's `max_connections`, with room for admin tools and backups. |
| `statement_timeout` | 5s | `DB_STATEMENT_TIMEOUT` | A runaway query is stopped by PostgreSQL. |
| `lock_timeout` | same | | A vote waiting too long on another request's lock gives up: 503 `vote_not_recorded`, and the browser retries with the same key. |
| `idle_in_transaction_session_timeout` | 15s | | A transaction left open cannot pin a connection. |
| Request deadline | 10s | `REQUEST_TIMEOUT_SECONDS` | Waiting for a free connection ends in 503 `busy` with `Retry-After`, never a hang. |

Live streams, CSV exports, uploads and the Super Admin's bulk vote operations have no request deadline. Bulk operations raise their own statement timeout to 10 minutes inside their transaction.

## Measured at 3 million votes

Synthetic data: 1 vote page, 20 categories × 8 nominees, 500,000 voters, 3,000,000 votes. Measured through the real API on one 8-core laptop, with PostgreSQL 16 and the API on the same machine, at the median of 5 requests:

| Endpoint | Before Phase 4 | After |
|---|---|---|
| Eligibility (24-hour check) | 0.8 ms | 0.9 ms |
| Public live results | 955 ms | 2.7 ms |
| Admin results | 1,038 ms | 2.3 ms |
| Admin dashboard stats | 6,204 ms | 59 ms |
| Admin voters, first page | 3,381 ms (and the page then loaded every voter) | 152 ms |
| Cast a vote, one at a time | (not measured) | 9.4 ms median, 14.8 ms p95 |

- **Cost of the counter triggers.** 25,000 inserts took 8.0 s with the triggers and 2.6 s without. That is about 0.2 ms per vote, an upper bound because the "without" run also skipped foreign-key checks.
- **Migration 008** built the derived tables from 3M votes in a few seconds.
- **The remaining admin cost** (59 ms and 152 ms) is counting 500,000 `edition_voters` rows for the tab counts and the voter total. That is acceptable for an admin screen. If it grows, keep those totals in the same trigger.

These are single-request latencies, not throughput. Load tests come in Phase 11.

### Repeat the measurements

```bash
createdb kea_perf
cd api
PERF_DATABASE_URL="postgres://localhost:5432/kea_perf?sslmode=disable" go test -run TestPerfEndpoints -v   # migrates; skips with no data
psql -q -d kea_perf -v votes=3000000 -v voters=500000 -f scripts/perf/seed.sql                             # about 1.5 minutes
PERF_DATABASE_URL="postgres://localhost:5432/kea_perf?sslmode=disable" go test -run TestPerfEndpoints -v
```

Never point `PERF_DATABASE_URL` at real data.

## Changing the schema

- Add a new numbered file in `migrations/`. Never edit one that has run anywhere except a throwaway database.
- Keep migrations backward-compatible with the running version where you can: add before you remove, and backfill in the same file.
- Rollback is a new forward migration, plus the backups described in the deployment documentation (Phase 12).
