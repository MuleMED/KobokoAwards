# KEA API

The backend for the KEA website and admin console in `../web`: Go (standard library HTTP server) and PostgreSQL.
It implements `../web/API_CONTRACT.md` (website and voting) and `../web/ADMIN_API_CONTRACT.md` (admin) under `/api/v1`.

## Run it locally
```bash
brew services start postgresql@16     # or any PostgreSQL 13+
createdb kea
cp .env.example .env                  # set KEA_SUPERADMIN_EMAIL / _PASSWORD (12+ characters)
go run .                              # http://localhost:8080, migrations run on start
```
Then run the website (`cd ../web && npm run dev`). It forwards `/api/v1` to this API, so open http://localhost:3100 and http://localhost:3100/admin.

On first start the API creates the one **Super Admin** from `KEA_SUPERADMIN_EMAIL` and `KEA_SUPERADMIN_PASSWORD`. A fresh database has **no vote pages**: the admin console asks you to create the first one.

`scripts/smoke-test.sh` exercises the running API end to end and cleans up after itself.

## Settings (`.env` or environment)
| Variable | What |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `SITE_URL` | The website's address; sign-in redirects and emailed links point here |
| `API_PUBLIC_URL` | Where browsers reach this API, normally `{SITE_URL}/api/v1` |
| `APP_ENV` | `production` turns on secure cookies and disables `DEV_VOTER_LOGIN` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in for voters. Authorised redirect URI: `{API_PUBLIC_URL}/auth/voter/google/callback` |
| `DEV_VOTER_LOGIN` | Local only: "Continue with Google" signs in a test voter when Google is not configured |
| `SMTP_ADDR`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Email for password resets and admin invitations. Without `SMTP_ADDR` the email is printed in the API log |
| `CLIENT_IP_HEADER` | Header your edge proxy always sets to the visitor's IP (Cloudflare: `CF-Connecting-IP`). Per-IP limits use it; `X-Forwarded-For` is never trusted. Without it, every visitor behind the website looks like one address |
| `DB_MAX_CONNS`, `DB_STATEMENT_TIMEOUT`, `REQUEST_TIMEOUT_SECONDS` | Pool size (20), longest query ("5s") and longest request (10). See `DATABASE.md` |
| `LIVE_RESULTS_INTERVAL_SECONDS`, `LIVE_RESULTS_MAX_CONNECTIONS` | How often live results are pushed (2), and how many live streams one instance holds (10000). Past the cap, pages poll instead |
| `UPLOAD_DIR`, `FILES_BASE_URL` | Where uploaded images are stored, and the URL prefix they are served from (`/api/v1/files`) |

## How it works
| File | What |
|---|---|
| `main.go` | Settings, database pool, migrations, first Super Admin |
| `httpx.go` | JSON helpers, sessions, CSRF (double-submit cookie), rate limits, security headers |
| `public.go` | Website content, vote pages, tallies, forms |
| `stream.go` | Live results: one broadcaster per vote page, shared by every viewer |
| `voters_admin.go` | The admin voter list (cursor pages) and CSV export |
| `google.go` | Voter sign-in with Google (OpenID Connect) |
| `voter.go` | Voter session, eligibility, casting votes |
| `admin.go` | Everything under `/admin` and `/auth/admin` |
| `files.go` | Image uploads, email, routes |
| `migrations/` | The schema, applied in order on start |

- **Voter sign-in.**
  - Google only, through OpenID Connect with PKCE and a nonce, using `go-oidc`. No OTP, email code or form.
  - The ID token's signature, issuer, audience, expiry, issue time and nonce are verified.
  - A voter **is** their Google `sub`. Email, name and photo are refreshed at each sign-in, and accounts are never merged by email.
  - Each sign-in rotates the session.
  - Failures return to the vote page as `?signin=cancelled|expired|failed|unverified|blocked|unavailable`.
  - Set up: in Google Cloud, create an OAuth client (Web application) with the redirect URI `{API_PUBLIC_URL}/auth/voter/google/callback`, then set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
  - Admin sign-in (email and password) is separate and unchanged.
- **Voting rules.**
  - The backend alone enforces one valid vote per Google account, per category, per rolling 24 hours, and only between the vote page's opening and closing times (database clock, UTC).
  - Each vote is one transaction that first takes Postgres advisory locks on (voter, idempotency key) and (voter, category), so simultaneous requests from any device or API instance cannot both count.
  - Replaying an `Idempotency-Key` returns the first vote; reusing it for a different vote answers 422.
  - Refusals answer 409 with `reason`, `last_vote_at_utc`, `next_eligible_at_utc` and `seconds_remaining`.
  - Voting is limited to 20 requests per minute per voter, not per IP.
- **Votes are kept.**
  - Votes are append-only and their foreign keys are `RESTRICT`: a category or nominee with votes cannot be deleted (withdraw the nominee instead).
  - "Clear all votes" and per-voter invalidation mark votes invalid with a reason and keep the rows; counts ignore them.
  - Only deleting a whole vote page removes votes: Super Admin, password, and the count goes to the audit log.
- **Security.**
  - Sessions are random tokens in HttpOnly, SameSite=Lax cookies; only their SHA-256 is stored.
  - Passwords use bcrypt.
  - Every POST, PUT, PATCH and DELETE needs the `X-CSRF-Token` header to match the CSRF cookie.
  - Sign-in, password reset, voting and the public forms are rate-limited per IP.
  - Uploads must be real PNG, JPEG or WebP files up to 5 MB. They are re-encoded, which strips their metadata.
  - Admin actions are written to `audit_log`.
- **Not yet built.**
  - "Publish changes" records the publish time, but the public pages show the live data rather than a published snapshot.
  - FAQs and the editable pages (terms, privacy, events, gallery, rules) have tables and public endpoints, but no admin editor yet. Until there is one, the website shows its built-in defaults.

## Deploy
`docker build -t kea-api .` builds a small image. Run it with `DATABASE_URL`, `SITE_URL` and the Google settings, and with a volume on `/data` for uploads. Put it behind the website, which forwards `/api/v1` to it through `API_ORIGIN`, or behind your load balancer on the same domain.

### Behind a CDN (Cloudflare)
Public answers are the same for everyone and say how long a CDN may keep them (`Cache-Control: s-maxage`): 5 seconds for vote status and live results, 60 seconds for content. Errors and anything personal are `no-store`. Cloudflare does not cache JSON by default, so add a Cache Rule:

- **Match:** URI path starts with `/api/v1/public/`, or matches `/api/v1/editions/*/public/tallies` exactly (not `.../tallies/stream`).
- **Then:** eligible for cache; edge TTL "use cache-control header from origin"; browser TTL "respect origin"; keep the query string in the cache key.
- Never add a rule for `/api/v1/voter`, `/api/v1/auth` or `/api/v1/admin`.
- Set `CLIENT_IP_HEADER=CF-Connecting-IP` on the API.

The live results stream must not be buffered by any proxy (the API sends `X-Accel-Buffering: no`). Each instance pushes results to up to `LIVE_RESULTS_MAX_CONNECTIONS` viewers with one database read per interval.
