# KEA production audit

Started 10 December 2026. A finding is **Open** until a phase fixes it *and* a test proves it; the status line under each finding says which.

## Progress

| Phase | Findings closed | Evidence |
|---|---|---|
| 1. Audit | (this file) | Measurements in section 2 |
| 0. Safety net | C1 | `git log`: baseline commit `65e6999` |
| 2. Google sign-in | C2, H2, L4 | `api/google_test.go` (7 tests, 23 with subtests), Playwright sign-in messages test; all Go tests, 31 Playwright tests and lint pass |
| 3. Voting engine | C4, C6 (votes), H1, M1, M2; H3 and M3 in part | `api/voting_test.go` (7 tests), lock-removal check, Playwright countdown test; all Go tests, 32 Playwright tests and lint pass |
| 5–6. Scale and live results | C3, H4, M13 | `api/stream_test.go` (3 tests), 2,000-stream measurement in `api/perf_test.go`; all Go tests, 33 Playwright tests and lint pass |
| 4. Database | C3 (query cost), H5, H11, M8, M10, M12 | `api/database_test.go` (4 tests), `api/perf_test.go` at 3M votes (numbers in `api/DATABASE.md`), Playwright admin voters test; all Go tests, 33 Playwright tests and lint pass |

**Decisions taken:** keep Go + pgx (approved 10 December 2026). Still open: the admin permission table (M4) and whether judges are needed. For H1 the default described there is in place until you decide otherwise.

## 1. What the repository actually is

The mission brief describes a different stack from the one in this folder. The brief says to treat the repository as the source of truth and to report conflicts, so they are listed here first.

| Brief says | Repository has | Consequence |
|---|---|---|
| API routes in `app/api/v1` (Next.js) | A separate **Go** API (`api/`, standard library `net/http`). Next.js only forwards `/api/v1/*` to it (`web/next.config.ts` rewrites). | Two services to deploy, not one. The browser still sees one origin, which is what matters for cookies. |
| Prisma ORM | **pgx v5** with hand-written SQL; migrations are embedded `.sql` files applied on start. | No Prisma queries exist to audit. I audited the SQL instead. |
| Cloudflare R2 for media | Uploads are written to **local disk** (`UPLOAD_DIR`, a Docker volume). | Only one API instance can run (H7). |
| Redis | **No Redis.** Rate limits are an in-memory map per process. | Limits are per instance and lost on restart (H3). |
| Judges sign in with email and password | Only two admin roles exist: `super_admin` and `admin`. **No judge role.** | Nothing to preserve for judges. If judges are needed, that is new work. |
| `BUILD.md` phases; legacy `admin/` directory | Neither exists. The admin console lives in `web/app/admin`. | Nothing to respect or protect there. |
| Small, reviewable changes | **The project is not a git repository.** | There is no history, no review, no rollback (C1). |

**Recommendation:** keep Go + pgx. They work, they are tested, and the brief forbids replacing working architecture or rewriting without need. Moving to Next.js API routes and Prisma would be a rewrite of the whole backend. Add R2 as a storage backend in the Go API. Add Redis only if a measured need appears; Postgres and Cloudflare can cover rate limiting at this scale. **This needs your decision before Phase 2.**

## 2. Evidence gathered

- **Live results query, measured.** I built a throwaway database (since dropped) with 3,000,000 votes, 500,000 voters, 20 categories and 160 nominees. The query behind live results and the admin results page (`tallySQL`, `api/public.go`) took **0.85–0.91 s per run** on an 8-core laptop, over three runs.
- **Eligibility check, measured.** On the same data, the 24-hour check uses an index-only scan on `votes_voter_category` and took **0.77 ms**. This part scales.
- **Dependencies.** `npm audit --omit=dev` reports 0 known vulnerabilities. `govulncheck` and `k6` are not installed, so the Go modules have **not** been scanned and no load test has been run.
- **No load test has been run.** No capacity figure in this file is measured unless it says so.

## 3. Findings

Severity: **CRITICAL** = can produce wrong results, lose votes, or take the platform down at expected traffic. **HIGH** = serious security or scale problem. **MEDIUM** = should be fixed before launch. **LOW** = tidy-up.

### CRITICAL

**C1. No version control.**
- *Where:* the whole project (`git status` → "not a git repository").
- *Impact:* there is no history, no way to review a change, and no way to roll back a bad deploy. Every later phase depends on small, reviewable, revertible changes.
- *Fix:* `git init`, a `.gitignore` check that `.env` files and `uploads/` stay out, and a first commit before any hardening.
- *Verify:* `git log` shows the baseline; `git status` is clean; `git ls-files` contains no `.env` file.
- **Status: Fixed and verified.** Repository initialised on `main`, baseline commit `65e6999`. `.gitignore` excludes every `.env` and `.env.local` (only the three `.example` files are tracked), `uploads/`, `node_modules`, build output and `.claude/settings.local.json`. No remote and no CI yet (M11).

**C2. Voters are identified by email, not by Google's `sub`.**
- *Where:* `api/voter.go` `signInVoter`: `INSERT … ON CONFLICT (email) DO UPDATE SET google_sub = coalesce(voters.google_sub, EXCLUDED.google_sub)`. Schema: `voters.email UNIQUE`, `google_sub` nullable.
- *Impact:*
  - A *different* Google account that presents an email an earlier account used (a recycled address, or a Workspace account re-created) signs in as the **earlier voter**: same ID, same vote history, same cooldowns.
  - A voter whose Google email changes gets a new row; the insert then collides with the existing `google_sub` unique index, which `ON CONFLICT (email)` does not handle. The result is a **500 error** and the voter cannot sign in.
- *Fix:* migrate to `google_sub` as the identity key (`NOT NULL` for Google voters, unique). Keep email as an updatable attribute and never merge on email alone. Add `email_verified`, `name`, `picture_url` and `last_login_at`.
- *Verify:* Go tests for: same sub with a new email → same voter; new sub with an old email → a different voter; repeat login → no duplicate row.
- **Status: Fixed and verified.**
  - Migration `006_voter_google_identity.sql`:
    - `google_sub` is `NOT NULL UNIQUE` and is the only lookup key;
    - email is no longer unique (indexed for admin search);
    - new columns `email_verified`, `name`, `picture_url`, `last_login_at`.
  - Rows without a sub:
    - the local test voter became `dev-voter`;
    - any other row becomes `legacy-no-sub:<id>`. It keeps its votes and cooldowns but can never be signed into, because nothing safely links it to a Google account.
  - Applied to the local `kea` database: 1 voter (the dev voter) kept its id and its 1 vote.
  - Test: `TestGoogleIdentityIsTheSubNotTheEmail`.

**C3. Live results will overload the database at modest readership.**
- *Where:* `api/public.go` `tallyStream`: every connected browser re-runs `tallySQL` every 5 seconds. `tallySQL` counts every vote of the vote page by joining `votes` each time. The admin results page uses the same query.
- *Impact (measured):* about 0.9 s of database time per run at 3M votes. One viewer costs about 0.18 s of database time per second, so **roughly 40–45 open results pages would keep all 8 cores busy**. Voting shares that same database, so popular live results would slow or stop voting.
- *Fix:*
  - Keep authoritative counts in a per-nominee counter table, updated inside the vote transaction. Keep the `votes` rows as the record and make the counts rebuildable from them.
  - Run one broadcaster per vote page per instance that reads the counts once per interval and fans the same payload out to all connected clients. Add event IDs and bounded per-client buffers.
  - Serve the snapshot endpoint with a short CDN cache.
- *Verify:*
  - A reconciliation test: counters equal `count(*)` from `votes` after concurrent voting.
  - A k6 test with N SSE clients showing database queries stay flat as N grows.
- **Status: Fixed and verified** (query cost in Phase 4, streaming in Phase 6).
  - Migration 008 adds `vote_counts` (per nominee, in 16 slots), kept by a trigger in the vote's own transaction, with `vote_counters_rebuild()` to recompute it from `votes`.
  - Live results, admin results and winners read the counts. At 3M votes the results query went from 955 ms to 2.7 ms (measured through the API; table in `api/DATABASE.md`).
  - At ~3 ms, the database is no longer what limits how many people can watch.
  - Phase 6: one broadcaster per vote page per instance (`api/stream.go`) reads the counts every 2 s while anyone watches and gives every viewer the same frame.
    - Each viewer holds at most one pending frame (the newest), so a slow phone cannot build a queue. A write that blocks for 10 s drops that viewer.
    - Frames carry a content-derived id, the same on every instance; a browser reconnecting with `Last-Event-ID` is not re-sent what it has.
    - A connection cap per instance (`LIVE_RESULTS_MAX_CONNECTIONS`, default 10,000) answers 503; the page then polls the CDN-cached snapshot every 30 s.
    - Shutdown ends open streams first, so a deploy does not wait on them.
    - The broadcaster stops when the last viewer leaves.
  - Measured on the 3M-vote database: 2,000 open streams caused 5 result reads in 10 s (one per interval, not one per viewer), and a new vote reached all 2,000 between 1.70 and 1.71 s after it was cast.
  - Tests: `TestLiveResultsFanOut` (200 viewers: same frame, flat reads, half disconnect mid-stream, the rest see the vote, no repeat on reconnect, broadcaster stops); `TestLiveResultsSlowViewerCapAndShutdown`.
  - Not measured: tens of thousands of streams across several instances. That needs the load tests (Phase 11).
  - Tests: `TestVoteCountersReconcile` compares the counts with a fresh count of the votes after 60 concurrent voters, duplicates, invalidations and a rebuild; `TestConcurrentVotes` checks the tally against the rows.
  - That test caught a real bug before release: a trigger variable named like a column made every vote insert fail. It was fixed in the unreleased migration.

**C4. Submitted votes can be deleted silently, by any admin.**
- *Where:*
  - `votes` foreign keys are `ON DELETE CASCADE` to `voters`, `categories` and `nominees` (`migrations/001_init.sql`).
  - `DELETE /admin/nominees/{id}` and `DELETE /admin/categories/{id}` (`api/admin.go`) need any admin role and no password.
  - `clear/nominees` and `clear/categories` need any admin plus a password.
  - Deleting a vote page also deletes its votes.
- *Impact:* deleting a nominee in the middle of voting erases every vote cast for them. The audit log records only "nominee.delete <id>", not how many votes went with it. This breaks "never silently delete historical voting records".
- *Fix:*
  - Change the vote foreign keys to `RESTRICT`.
  - Refuse to delete a category or nominee that has votes; offer "withdraw" (hidden from voting) instead.
  - Replace hard vote deletion with an audited invalidation (who, when, reason). Counts exclude invalidated votes.
  - Keep full vote-page deletion for the Super Admin only, with an export first.
- *Verify:* Go tests: deleting a nominee with votes is refused; invalidation needs a reason, writes audit, changes the tally, and keeps the row.
- **Status: Fixed and verified.**
  - Migration 007:
    - the vote foreign keys are `ON DELETE RESTRICT`;
    - new columns `invalidated_at`, `invalidated_by`, `invalidation_reason`, with a CHECK that requires a reason of at least 5 characters;
    - a trigger makes votes append-only: a vote cannot be edited, and an invalidation cannot be undone;
    - new `nominees.withdrawn`.
  - API:
    - deleting a nominee or category with votes answers 409 `has_votes`;
    - "Clear all votes" now **invalidates** them, with a reason, inside one transaction with its audit entry;
    - a Super Admin can invalidate one voter's votes (`POST /admin/voters/{id}/invalidate-votes`: reason and password required);
    - withdrawn nominees are hidden from voting and from the public count, but stay in the admin results.
  - Counts and the 24-hour rule use valid votes only, through the new partial index `votes_valid_voter_category`.
  - Deleting a whole vote page is the one remaining way to remove votes. It needs the Super Admin and the password, and the number of votes removed is written to the audit log in the same transaction.
  - Admin console:
    - withdraw and reinstate buttons on each nominee;
    - "Clear all votes" asks for a reason;
    - the delete dialogs explain that a category or nominee with votes cannot be deleted.
  - Test: `TestVotesAreKeptAndInvalidationIsAudited` exercises the API, and also checks that the database itself refuses a delete and an edit.
  - Not done yet: an admin screen for per-voter invalidation (the API exists; the screen comes with Phase 9's admin work).

**C5. No backups.**
- *Where:* `docker-compose.yml`: the database is a single volume (`db-data`) and uploads are another volume (`uploads`). There is no backup job, no off-site copy and no restore procedure.
- *Impact:* one disk failure or one `docker compose down -v` loses every vote and every image.
- *Fix:*
  - Scheduled `pg_dump`, plus WAL archiving if the RPO must be under a day, written to off-site object storage (R2) with retention and delete protection.
  - Media moves to R2 (see H7).
  - A documented restore procedure, with a target RPO and RTO.
- *Verify:* a scripted restore into a fresh database, then row counts and the tally compared against the source.

**C6. Every visitor shares one rate-limit bucket.** *Found in Phase 3, confirmed by capture.*
- *Where:* `clientIP` (`api/httpx.go`) and the Next.js `/api/v1` rewrite.
- *What I observed:* I captured what the website proxy sends to the API.
  - When the browser sends `X-Forwarded-For: 6.6.6.6`, the API receives exactly that, so the visitor chooses their own IP.
  - When the browser sends nothing, no header is added and the connection comes from the website server. Every visitor then has the same address.
- *Impact:*
  - The old vote limit of 30 per minute per IP was in effect **30 votes per minute for the whole site**.
  - The admin sign-in limit (10 per 15 minutes) and the nomination limit (10 per hour) are shared by everyone, so one person can lock out all admins or all nominators.
- *Fix:*
  - Voting is now limited per voter (20 per minute per Google account), not per IP.
  - `X-Forwarded-For` is never read.
  - The API trusts only `CLIENT_IP_HEADER`, a header the edge proxy always overwrites (Cloudflare: `CF-Connecting-IP`). It falls back to the connection address and warns at start-up in production when the header is unset.
- *Verify:* `TestVoteRateLimitIsPerVoter` (30 voters behind one IP all vote; one flooding voter gets 429) and `TestClientIPAndLimiterBounds`.
- **Status:**
  - **Votes: fixed and verified.**
  - **Other per-IP limits: require infrastructure configuration.** Put Cloudflare (or another proxy that overwrites a client-IP header) in front, set `CLIENT_IP_HEADER`, and accept origin traffic only from that proxy. Until then, admin sign-in and the public forms share one bucket. M5 (per-account sign-in limits) removes the admin sign-in part of this in Phase 7.

### HIGH

**H1. The scheduled opening time is not enforced.**
- *Where:* the `edition_state()` SQL function checks only the closing time. `voting_opens_at_utc` is never read when voting.
- *Impact:*
  - If an admin sets voting to "open" before the scheduled time, votes are accepted early.
  - A "scheduled" page never opens by itself at its opening time.
  - The brief requires the server to check that UTC now lies between opening and closing.
- *Fix:* make `edition_state` also return `scheduled` while `now() < voting_opens_at_utc`, and decide whether "scheduled" opens automatically at that time (**business decision: please confirm**).
- *Verify:* Go tests: vote before opening → `not_open`; after closing → `closed`; paused → `paused`.
- **Status: Fixed and verified.**
  - Migration 007 replaces `edition_state` with a three-argument version, used everywhere: `open` before `voting_opens_at_utc` counts as `scheduled`, and `open` at or after the closing time counts as `closed`.
  - A `scheduled` page still never opens by itself; opening stays an admin action, as before.
  - If an admin opens voting before the opening time, the server holds it until that time, and the admin console says when it will open.
  - Test: `TestVotingRefusals` covers closed, paused, scheduled, before opening and after closing.

**H2. Google sign-in is OAuth with `userinfo`, not verified OIDC.**
- *Where:* `api/voter.go` `googleStart` and `googleIdentity`.
- *Impact:*
  - No PKCE and no nonce.
  - The ID token is never verified (the code calls the `userinfo` endpoint over TLS, which is acceptable but not what the brief asks for).
  - The scope is `openid email`, so name and photo are never received.
  - A cancelled login (`error=access_denied`), a Google outage or a failed exchange all redirect back with no message; the voter cannot tell what happened.
  - When Google is not configured in production, "Continue with Google" silently redirects back.
- *Fix:* use a maintained OIDC library (`github.com/coreos/go-oidc/v3` with `golang.org/x/oauth2`) for discovery, JWKS signature checks, issuer, audience, expiry, `iat` and nonce. Add PKCE (S256), scope `openid email profile`, explicit error codes back to `/vote?signin_error=…`, and a regenerated session after sign-in. There is no OTP or extra step; the current flow already has none and will not gain one.
- *Verify:* Go tests against a local fake OIDC provider (signed JWTs): good token, wrong audience, wrong issuer, expired, bad nonce, unverified email, replayed code, cancelled login.
- **Status: Fixed and verified** (against a fake provider; see "Requires external configuration" below).
  - `api/google.go` uses `go-oidc` v3.22 and `x/oauth2` v0.38:
    - discovery and Google's published keys (refreshed by the library);
    - signature, issuer, audience and expiry checked by the library;
    - nonce, issue time (±5 min, at most 15 min old) and `sub` checked by KEA.
  - PKCE S256; scope `openid email profile`; `prompt=select_account`.
  - The PKCE verifier and nonce are stored server-side in `oauth_states`. Only the state goes in an HttpOnly cookie. The row is deleted as it is read, so each code is exchanged at most once.
  - Errors come back to the vote page as `?signin=` with one of: `cancelled`, `expired`, `failed`, `unverified`, `blocked`, `unavailable`. A Google 5xx or timeout counts as `unavailable`; a refused code counts as `failed`. A failed discovery is cached for 10 s, so an outage does not stack up requests.
  - The vote page explains each reason and hides it once the voter is signed in. There is still no OTP, email code or form.
  - Tests:
    - `TestGoogleSignInHappyPath`;
    - `TestGoogleSignInRejectsBadTokens`: 9 cases, among them a forged signature and a missing email;
    - `TestGoogleCallbackStatePKCEAndReplays`: PKCE mismatch, forged state, login CSRF, expiry, duplicate callback (one exchange only), cancel, open redirect;
    - `TestGoogleUnavailableAndBlocked`;
    - `TestGoogleNotConfigured`;
    - Playwright: "a failed or cancelled Google sign-in explains itself".
  - **Requires external configuration:** a Google Cloud OAuth client (Web application) with the redirect URI `{API_PUBLIC_URL}/auth/voter/google/callback`, and `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` set. The real Google flow has not been run, because no credentials are configured here.

**H3. Rate limiting can be bypassed, and it would block legitimate voters.**
- *Where:* `api/httpx.go` `clientIP`, `rateLimiter`.
- *Impact:*
  - The limiter keys on the **first** `X-Forwarded-For` value, which the client controls unless a proxy in front overwrites it. An attacker can rotate fake IPs to defeat the login, password-reset and form limits, and grow the in-memory map without bound until the hourly sweep. That is a memory exhaustion route.
  - The vote limit is 30 per minute **per IP**. Ugandan mobile networks put many phones behind one carrier-grade NAT address, so real voters at a busy event would be refused.
  - Limits are per process, so with two instances they double.
- *Fix:*
  - Trust `X-Forwarded-For` only from configured proxy hops (Cloudflare `CF-Connecting-IP` when behind Cloudflare).
  - Rate-limit voting **per voter**, not per IP. The 24-hour rule already bounds real votes, so the limit only needs to stop floods.
  - Cap the limiter's size, and move the limits that must be shared to Postgres or Cloudflare rules.
- *Verify:* tests: a spoofed header does not change the key; the map size stays bounded under a flood; 200 voters from one IP can each vote.
- **Status: Fixed and verified in part.**
  - Done:
    - the spoofable header is no longer read;
    - voting is limited per voter;
    - the limiter holds at most 200,000 keys and fails closed when full;
    - tests as listed under C6.
  - **Still outstanding:** the limits are per process, which matters once there are several API instances. That is Phase 5, with the shared-limit design.

**H4. Nothing public can be cached.**
- *Where:* `writeJSON` sets `Cache-Control: no-store` on every response, including public, non-personal endpoints such as categories, nominees, content and vote status.
- *Impact:* every page view reaches Go and Postgres, and Cloudflare cannot absorb a traffic spike.
- *Fix:* `public, s-maxage=…, stale-while-revalidate=…` on non-personal public endpoints. Keep `no-store` on anything with a session, eligibility or admin data, and add `Vary: Cookie` where needed.
- *Verify:* a test that asserts the headers per route group; a k6 run with the CDN in front, reporting the cache hit ratio.
- **Status: Fixed in the API and tested; the CDN rule is infrastructure work for you.**
  - Successful public GETs send `public, max-age=0, s-maxage=…, stale-while-revalidate=…, stale-if-error=…`: 5 s for vote status and live results, 60 s for content, nominees and categories.
  - Errors, the stream, and everything under `/voter`, `/auth` and `/admin` stay `no-store`. No public endpoint reads or sets a cookie, so `Vary: Cookie` is not needed.
  - Test: `TestCacheHeaders` checks each route group, including that a 404 and personal data are never cacheable.
  - Cloudflare does not cache JSON by default: a Cache Rule must mark `/api/v1/public/*` and `/api/v1/editions/*/public/tallies` eligible, respect origin headers, and keep query strings in the cache key (documented in `api/README.md`). The cache hit ratio can only be measured with the CDN in front.

**H5. Admin reporting scans every vote, several times per request.**
- *Where:* `GET /admin/editions/{e}/stats` (`api/admin.go`).
  - It builds a CTE of all the page's votes, then runs `count(*)`, `count(DISTINCT voter_id)` and 15 hourly subqueries over it.
  - `/voters` groups all votes by voter with offset pagination plus a full `count(*)`.
  - `/results` runs `tallySQL`.
- *Impact:* each admin dashboard refresh costs several full scans; at millions of votes that is seconds of database time per refresh. Not measured yet; the query shape is the same as C3.
- *Fix:* read the counters from C3, keep an hourly rollup table, and use keyset pagination for voters.
- *Verify:* `EXPLAIN ANALYZE` at 3M votes before and after, with the numbers recorded here.
- **Status: Fixed and verified.**
  - Stats read `vote_counts`, `vote_hourly` and `edition_voters`: 6,204 ms → 59 ms at 3M votes.
  - The voter list uses `edition_voters` with a keyset cursor: first page 3,381 ms → 152 ms (see M12).
  - Each vote costs about 0.2 ms more for the triggers (upper bound, measured) on a 9.4 ms vote.

**H6. Production cookies are not marked Secure under Docker Compose.**
- *Where:* `docker-compose.yml` sets `COOKIE_SECURE: ${COOKIE_SECURE:-false}`. That overrides the code's default, which is "Secure when `APP_ENV=production`".
- *Impact:* session cookies can be sent over plain HTTP (for example after a downgrade) unless the operator remembers to set the variable.
- *Fix:* drop the override so production defaults to Secure, and refuse to start in production with `COOKIE_SECURE=false` unless an explicit override is set. Add HSTS (H9).
- *Verify:* a config test: production + no override → Secure.

**H7. Media storage prevents a second API instance.**
- *Where:* `api/files.go` and `api/images.go`: uploads go to local disk. The in-memory `pending` map makes image requests wait for processing on the same process.
- *Impact:* only one API instance can serve images correctly, so the API is a single point of failure and cannot scale out. R2 is not implemented.
- *Fix:* a storage interface with local and R2 (S3 API) backends; serve images from R2 behind Cloudflare. Processing status moves to the database.
- *Verify:* tests against a local S3-compatible server; two API instances serving the same upload.

**H8. Winner publication is not a human confirmation step.**
- *Where:* `POST /admin/editions/{e}/winners/publish` and `GET /public/editions/{e}/winners`.
- *Impact:*
  - "Winners" are computed live as the top vote count. A tie is broken silently by display order.
  - Any admin can publish, without a password, even while voting is still open.
  - After publishing, the public list keeps re-computing from live votes. Nothing stores which nominee a human confirmed.
- *Fix:*
  - A `winners` table with one confirmed nominee per category, set by an admin and shown with its count and any tie.
  - Publishing needs the Super Admin, a password, and voting closed.
  - The public endpoint reads the stored winners only.
- *Verify:* tests: publish refused while voting is open, refused for a plain admin, refused with unconfirmed categories; a tie must be resolved by a person.

**H9. The website and admin pages send no security headers.**
- *Where:* `web/next.config.ts` has no `headers()` and there is no middleware. Only the Go API's own responses carry `X-Frame-Options` and `nosniff`.
- *Impact:*
  - The admin login and every page can be framed (clickjacking).
  - No Content Security Policy, which would limit the damage of any XSS.
  - No HSTS.
- *Fix:* `frame-ancestors 'none'` (plus `X-Frame-Options`), a CSP tuned to the site, HSTS in production, `nosniff`, `Referrer-Policy` and `Permissions-Policy`.
- *Verify:* a Playwright test that reads the response headers on `/`, `/vote` and `/admin/login`.

**H10. The website image runs on an end-of-life Node.js.**
- *Where:* `web/Dockerfile` uses `node:20-alpine`. Node 20 reached end of life in April 2026; the local machine also runs v20.19.0.
- *Impact:* no security updates for the runtime that serves every page.
- *Fix:* move to Node 22 or 24 LTS after a full build and test run.
- *Verify:* the image builds; Playwright and lint pass on the new runtime.

**H11. No server timeouts and no database pool limits under load.**
- *Where:* `api/main.go`: the `http.Server` sets only `ReadHeaderTimeout`. The pgx pool uses its default size, max(4, CPUs). There is no `statement_timeout` and no wait limit for a connection.
- *Impact:* in a spike, requests queue for a pool connection until the client gives up, and slow request bodies hold goroutines. The API degrades into timeouts instead of answering "busy" quickly.
- *Fix:*
  - `ReadTimeout`, `IdleTimeout`, and per-route write deadlines (with an exemption for SSE).
  - An explicit pool size from configuration.
  - `statement_timeout` and `idle_in_transaction_session_timeout` on the connection.
  - A pool-wait timeout that returns 503 with `Retry-After`.
- *Verify:* a test with a tiny pool and a slow query: the API returns 503 quickly and does not hang.
- **Status: Fixed and verified.**
  - Pool size, `statement_timeout`, `lock_timeout` and `idle_in_transaction_session_timeout` are set on every connection (see the defaults in `api/DATABASE.md`).
  - Each request has a 10 s deadline (streams, exports, uploads and bulk admin work excepted). Timeouts and pool exhaustion answer 503 `busy` with `Retry-After`.
  - The server sets `ReadTimeout`, `IdleTimeout` and `MaxHeaderBytes`.
  - Test: `TestOverloadAnswers503Quickly`:
    - with the only connection taken, the API answers 503 in under 2 s;
    - a vote blocked on a lock answers 503 `vote_not_recorded`, records nothing, and succeeds on retry with the same key.

### MEDIUM

**M1. Reusing an idempotency key for a different vote returns the first vote.**
- *Where:* `castVote` (`api/voter.go`).
- *Impact:*
  - A key replayed with a different category or nominee answers 201 with the earlier vote. A client bug would look like success.
  - Two concurrent requests sharing a key but naming different categories take different locks; the second fails on the primary key with a 500.
- *Fix:* store a hash of the request with the key; return 422 `idempotency_mismatch` when it differs; take the lock on the voter and key as well.
- *Verify:* tests for replay with the same body, replay with a different body, and concurrent same-key requests.
- **Status: Fixed and verified.**
  - The SHA-256 of `category|nominee` is stored with each key. Reusing a key for another vote answers 422 `idempotency_mismatch`.
  - A replay of the same request answers 201 with the original vote and an `Idempotent-Replayed: true` header.
  - The transaction locks (voter, key) and then (voter, category), always in that order, so it cannot deadlock.
  - A database error during the vote answers 503 `vote_not_recorded`, never a 201.
  - Tests: `TestVoteIdempotency`, and `TestConcurrentVotes` (30 simultaneous copies of one request → one vote).

**M2. The "already voted" answer lacks the fields the brief requires.**
- *Where:* `eligibilityResult`.
- *Impact:* the 409 and eligibility responses carry only the next eligible time. There is no category ID, no previous vote time and no remaining seconds.
- *Fix:* add `category_id`, `last_vote_at_utc`, `next_eligible_at_utc` and `seconds_remaining` (computed by the server).
- *Verify:* a test on the JSON shape; a Playwright test that the countdown never goes negative and that the button re-enables at zero.
- **Status: Fixed and verified.**
  - Eligibility responses and 409 vote refusals now carry `category_id`, `last_vote_at_utc`, `next_eligible_at_utc`, `seconds_remaining` (rounded up) and `server_time_utc`, all from the database clock.
  - The vote page counts down from `seconds_remaining`, so a wrong phone clock does not matter. It never shows a negative time, and at zero it asks the server again.
  - Tests: `TestVotingRules` (JSON shape) and the Playwright test "when a cooldown ends the page asks the server again, even if the phone clock is wrong" (the phone clock is set a day behind).

**M3. The audit log is thin, can be edited, and may silently miss entries.**
- *Where:* the `audit_log` table and `a.audit()`.
- *Impact:*
  - There is no IP, no user agent, no reason and no before/after detail.
  - The application's database user can UPDATE or DELETE rows.
  - Write errors are ignored, and the audit row is written outside the transaction of the action it records.
- *Fix:*
  - Add `ip`, `detail jsonb` and `reason`.
  - A trigger that rejects UPDATE and DELETE.
  - Write the audit row inside the action's transaction for vote-affecting actions.
- *Verify:* tests: an UPDATE on `audit_log` fails; invalidation without a reason is refused.
- **Status: Fixed in part.**
  - Done:
    - `audit_log` has `detail jsonb` and `ip`;
    - actions that affect votes write their audit entry inside their own transaction, with counts and reasons;
    - audit write failures are logged instead of being dropped silently;
    - nominee withdraw and reinstate are audited.
  - **Still outstanding (Phase 7):** a trigger that makes `audit_log` append-only, user agents, and before/after detail on edits.

**M4. Every admin can do almost everything.**
- *Where:* the `h(...)` routes in `api/admin.go`.
- *Impact:* any `admin` can open, pause or close voting, publish winners, block voters, delete categories and nominees, and export results. Only invitations, vote clearing and vote-page deletion are Super Admin only.
- *Fix:* agree a permission table (**business decision**), enforce it on the server, and test it per route.
- *Verify:* a table-driven test covering every admin route and both roles.

**M5. Admin password login has no per-account lockout.**
- *Where:* `adminLogin`.
- *Impact:* the only defence is the per-IP limit, which H3 shows can be bypassed.
- *Fix:* a per-account failure counter with a backoff, and logging of failed attempts. Email and password stay as the method, as the brief requires.
- *Verify:* a test: N bad passwords lock that account for a period, even across IPs.

**M6. No structured logs, request IDs or metrics.**
- *Where:* the API uses `log.Printf` only. There are no access logs, no request IDs and no metrics endpoint.
- *Impact:* an incident on voting night cannot be traced, and the load-test measurements the brief asks for have nothing to read from.
- *Fix:*
  - `log/slog` JSON logs with a request ID (accepted from Cloudflare, or generated) and access logs with latency.
  - Auth and vote events logged without personal data beyond the voter ID.
  - A Prometheus-format metrics endpoint covering pool stats, request latency, vote counts, SSE connections and rejections by reason.
- *Verify:* a test that a request ID is echoed and appears in the log line.

**M7. Thin health checks.**
- *Where:* `GET /healthz` only pings the database. Docker Compose defines no health check for `api` or `web`.
- *Fix:* separate liveness and readiness endpoints (readiness includes the database and migrations), with health checks in Compose.
- *Verify:* readiness returns 503 when the database is stopped.

**M8. Migrations race when two instances start together.**
- *Where:* `migrate()` in `api/main.go` takes no lock.
- *Fix:* take a `pg_advisory_lock` around the migration loop.
- *Verify:* a test that starts two migrators concurrently.
- **Status: Fixed and verified.** `migrate` holds a session advisory lock on one connection while it runs. Test: `TestMigrationsTakeTurns` (4 concurrent migrators).

**M9. Missing error boundaries in the web app.**
- *Where:* `web/app/` has `(public)/error.tsx` and `loading.tsx` only. There is no `global-error.tsx` and no error boundary for `/admin`.
- *Impact:* an error in the root layout or the admin console shows a blank page.
- *Fix:* add `global-error.tsx` and `app/admin/error.tsx`, in the existing visual style.
- *Verify:* a Playwright test that forces an error and sees the recovery screen.

**M10. Offset pagination with a full count on every list.**
- *Where:* the `page()` helper in `api/httpx.go`.
- *Impact:* fine for small tables, but slow for vote-derived lists.
- *Fix:* keyset pagination for voters and votes; keep `page()` for small tables.
- *Verify:* `EXPLAIN` at scale.
- **Status: Fixed for the voter list** (keyset on `(last_vote_at, voter_id)`, see M12). The other lists are small tables and keep offset pagination.

**M11. No CI, Go vulnerability scan or load-test tooling.**
- *Fix:* a CI workflow running `go vet`, `go test`, `govulncheck`, `npm run lint`, `tsc`, Playwright and `npm audit`; k6 scripts in `loadtest/`.
- *Verify:* a green CI run.

**M12. The admin voters page downloaded every voter.** *Found in Phase 4.*
- *Where:* `web/lib/admin/admin-api.ts` `list()`, used by `/admin/voters`.
- *Impact:* the page fetched all pages of 100 to filter and search in the browser. At 2 million voters that is about 20,000 requests and hundreds of megabytes per visit, plus a full GROUP BY over all votes on every request.
- *Fix:*
  - `GET /admin/editions/{e}/voters` pages with a cursor, filters by status or flag, and searches by the start of an email (prefix index).
  - Tab counts come with the first page.
  - The CSV export streams from the server in batches of 5,000, is audited, and escapes spreadsheet formulas.
  - The page shows "Show more voters".
- **Status: Fixed and verified.**
  - `TestVoterListPagesFiltersAndExports`: 3 pages with no duplicates, newest first, filter, search with literal `_`, a bad cursor, CSV rows, formula escaping, audit.
  - Playwright "admin voters load page by page and search on the server" checks that one request loads one page.
- Seen while writing that test: an unexpected API answer takes down the whole admin page ("This page couldn't load"). That is M9, Phase 8.

**M13. Live results arrived truncated in browsers.** *Found in Phase 6.*
- *Where:* the old `tallyStream` wrote `json_agg` output straight into `data:`; PostgreSQL puts line breaks between the items, and in server-sent events a line break ends the data field.
- *Impact:* with more than one nominee, each frame reached the browser as an incomplete line of JSON. The page's `catch { /* ignore malformed frames */ }` hid it, so live updates silently did nothing and only the 30 s poll refreshed results.
- *Fix:* every frame is compacted onto one line (`frameFor` in `api/stream.go`).
- **Status: Fixed and verified.** `TestLiveResultsFanOut` parses each frame as an `EventSource` would; it failed before the fix.

### LOW

- **L1.** The CSRF cookie has no `__Host-` prefix and is not rotated on sign-in. Double-submit plus SameSite=Lax is adequate; tighten when touching sessions.
- **L2.** `defaultEditionSQL` is re-run once per row in `/public/editions`. That is cheap at today's sizes; compute it once.
- **L3.** `readJSON` detects an empty body by comparing the error text with `"EOF"`; use `errors.Is(err, io.EOF)`.
- **L4.** Voter sessions last 30 days with no rotation. That suits returning voters; rotate the token on each sign-in (already a new token) and on privilege changes.
  - **Status: Fixed and verified.** Each sign-in now deletes the session token the browser arrived with before issuing a new one, which protects against session fixation. Blocking a voter already ends their sessions. Logout needs CSRF and deletes the session row.
  - Test: `TestVoterSessionRotationLogoutAndExpiry`, which also covers expired sessions and a request with no session.

## 4. Checked and sound

These were inspected and need no change. They will keep their tests.

- **Concurrency of the 24-hour rule.** `castVote` takes `pg_advisory_xact_lock(voter, category)` *before* reading the last vote, inside one transaction, under READ COMMITTED. Each statement sees the latest committed vote, and the lock lives in Postgres, so it works across instances. Two simultaneous votes cannot both pass.
- **The 24-hour lookup is fast at scale** (index-only scan, 0.77 ms at 3M votes, measured with the original index; the Phase 3 index is the same shape with `WHERE invalidated_at IS NULL`).
- **The concurrency test discriminates.** With the advisory locks removed, `TestConcurrentVotes` fails: one voter got 4 votes into a category from 40 simultaneous devices. With the locks it passes (1 accepted, 39 refused).
- **No outbox was added.** Nothing is published after a vote: live results read the database, so there is no event that could be lost between the commit and a broker. Phase 4's counters are updated inside the vote transaction for the same reason.
- **The vote is one transaction:** the vote row and the idempotency row commit together, or neither does.
- **No unique constraint stops a legitimate vote after 24 hours.**
- **Passwords:** bcrypt cost 12, with timing equalised for unknown accounts.
- **Session tokens:** 256-bit random; only the SHA-256 is stored; cookies are HttpOnly.
- **The dev voter login** cannot be enabled when `APP_ENV=production`.
- **Uploads:** images are content-sniffed, size- and pixel-capped (against decompression bombs), and re-encoded. File names are pattern-checked before serving, and served files are sandboxed by CSP.
- **Post-sign-in redirect** is limited to same-site paths (`safeReturn`).
- **The frontend vote button** reuses the same idempotency key on retry and makes a new key for a new choice (`web/components/voting-content.tsx`).
- **Public endpoints** do not expose voter emails; admin voter lists need an admin session.
- **Web dependencies:** `npm audit` reports 0 known vulnerabilities.

## 5. Capacity model (assumptions, not measurements)

2 million voters over a voting period is not 2 million at once. A working model, to be replaced by k6 measurements:

- **Peak hour:** assume 10% of all voters arrive in the busiest hour (opening or closing), each voting in about 10 categories. That is about 2M votes in an hour, about 560 votes/s on average, and about 1,700 votes/s in the peak minute (3× the average).
- **Cost per vote:** about 5 statements in one short transaction. The eligibility index lookup is under 1 ms. This rate is plausible for one well-sized Postgres, but it is **unmeasured**.
- **What breaks first today** is not voting. Live results (C3) would saturate the database at roughly 40 concurrent viewers. After that come uncached public pages (H4), the small connection pool (H11), and the single API instance tied to local disk (H7).

## 6. Proposed order of work

Each step is a small set of changes with its own tests. I stop after each phase for review.

0. **Safety net** (needs your approval): `git init`, a baseline commit, and a CI script.
1. **Phase 2, Google sign-in:**
   - C2: `sub` as the identity, with a data migration.
   - H2: verified OIDC with PKCE and nonce, plus profile fields and clear sign-in errors.
   - L1/L4: session and CSRF hardening.
   - Tests against a fake OIDC provider.
2. **Phase 3, voting engine:**
   - H1: the opening window.
   - M1: the idempotency mismatch.
   - M2: the eligibility response and the countdown.
   - H3: per-voter vote limits and trusted client IPs.
   - C4: vote retention and audited invalidation.
   - Concurrency tests that fire parallel votes at the real database.
3. **Phase 4, database:**
   - C3: counters.
   - H5: rollups and keyset pagination.
   - H11: pool size and timeouts.
   - M8: the migration lock.
   - Before and after `EXPLAIN ANALYZE` at 3M votes.
4. **Phases 5–6, scale and live results:**
   - H4: CDN caching.
   - The single SSE broadcaster with event IDs and bounded buffers.
   - Server timeouts and controlled 503s.
5. **Phase 7, security:**
   - H6: Secure cookies.
   - H9: headers.
   - H10: Node LTS.
   - H8: confirmed winners.
   - M3: the audit log.
   - M4: the permission table.
   - M5: lockout.
   - `govulncheck`.
6. **Phase 8, frontend:** M9 error boundaries, loading and retry states.
7. **Phases 9–12:**
   - Admin tests.
   - k6 suite and measured results.
   - M6/M7: structured logs, metrics and health checks.
   - C5/H7: R2 storage, backups and a timed restore drill.

**Decisions I need from you:**
1. Keep Go + pgx rather than moving to Next.js API routes and Prisma (recommended).
2. Approve `git init` and a baseline commit.
3. Whether a "scheduled" vote page should open by itself at its opening time.
4. Which actions plain admins may take (M4).
5. Whether a judge role is needed.
