# KEA website: backend API contract

The Go backend in `../api` serves the endpoints below under `/api/v1`. The website calls them at `NEXT_PUBLIC_API_BASE_URL` (normally `/api/v1` on its own origin, forwarded to `API_ORIGIN` by `next.config.ts`).
The TypeScript types for every response are in `lib/public-api.ts` and `lib/voting-api.ts`. `mocks/fixtures.json` has a sample response for each read endpoint.

## Conventions
- JSON everywhere. All times are UTC ISO-8601 strings, which the site shows in Africa/Kampala (EAT).
- **Lists** return `{ "items": [...], "total": n, "limit": n, "offset": n }` and accept `?limit=&offset=`. The site requests `limit=100` and pages through.
- **Errors** return `{ "error": { "code": "...", "message": "..." } }` with an appropriate HTTP status.
- **CORS.** If the API is on another origin, allow this site's origin with `credentials: true` for the voter and form endpoints, which use cookies.
- **CSRF.** Every POST sends `X-CSRF-Token`, using the value from the matching `/auth/.../csrf` endpoint.
- **Public data never includes voter identity.**

## Public content (read-only, cacheable)
| Method | Path | Returns |
|---|---|---|
| GET | `/public/editions` | List of `PublicEdition` `{id, name, year, edition_number, status: "active" \| "archived"}` |
| GET | `/public/editions/{edition}/categories` | List of `PublicCategory` `{id, name, description?, display_order, image_url?, nominee_kind?: "artist" \| "song" \| "album"}` |
| GET | `/public/editions/{edition}/nominees` | List of `PublicNominee` `{id, category_id, name, work_title?, bio?, images: [{url, alt_text?, display_order}]}` |
| GET | `/public/editions/{edition}/sponsors` | List of `PublicSponsor` `{id, name, logo_url?, description?, website_url?, level?, display_order}` (visible sponsors of that edition only) |
| GET | `/public/editions/{edition}/journal` | List of `PublicArticle` `{slug, title, excerpt?, category?, byline?, body?, cover_image_url?, published_at?}` (published and public only; body may be `{text: markdown}`) |
| GET | `/public/editions/{edition}/faqs` | List of `PublicFAQ` `{question, answer, display_order}` |
| GET | `/public/editions/{edition}/content` | List of `PublicSiteContent` `{edition_id?, content_key, title?, body}` |
| GET | `/public/content` | Site-wide content blocks (same shape). The key `public.profile` carries homepage copy (see `components/website-profile.tsx`). |
| GET | `/public/editions/{edition}/winners` | `{published: boolean, published_at_utc?, items: [{category_id, category, nominee_id, nominee, confirmed_at_utc}]}`. `items` must be empty until the admin publishes winners. |
| POST | `/public/nominations` | Body `{category_id, nominee_name, work_title?, reason?, submitted_by}` (email) → `201`. Only while the vote page has `nominations_open`; `409 nominations_closed` otherwise. Staff review them in the admin. CSRF from `GET /auth/public/csrf`. |
| POST | `/membership-requests` | Body `{name, email, phone?, category?, bio?, social_links?}`, returns `201 {status: "received", message}`. Returns `429` when rate limited. CSRF comes from `GET /auth/public/csrf` → `{csrf_token}`. |

## Voting
| Method | Path | Returns |
|---|---|---|
| GET | `/public/vote-pages` | `{items: [{slug, name, year, state, description?, logo_url?}]}`, newest first. `/vote` lists them when there is more than one; each is served at `/vote/{slug}`. |
| GET | `/public/voting/status` | `VotingStatus`: `{available, state: "unavailable" \| "scheduled" \| "open" \| "paused" \| "closed", edition_id?, name?, year?, timezone: "Africa/Kampala", server_time_utc?, voting_opens_at_utc?, voting_closes_at_utc?, show_public_results?, show_vote_page_when_closed?, google_sign_in_available?}` |
| GET | `/public/voting/categories` | `{items: VotingCategory[]}` for the active edition. Both voting endpoints take `?vote_page={slug}`; without it they answer for the vote page open now, else the newest. |
| GET | `/public/voting/nominees?category_id=` | `{items: VotingNominee[]}` |
| GET | `/editions/{edition}/public/tallies` | `VoteTally`: `{edition_id, frozen, results_published: false, items: [{category_id, category, nominee_id, nominee, votes, percentage}]}`. These are provisional counts. |
| GET (SSE) | `/editions/{edition}/public/tallies/stream` | `text/event-stream` sending `event: tallies` with a `VoteTally` JSON payload. The site falls back to polling every 30 s. |
| GET | `/auth/voter/google/start?return=/vote/{slug}` | Browser redirect to Google. After sign-in the backend sets the voter session cookie and redirects back to `{site}{return}` (a path on the site; default `/vote`). |
| GET | `/auth/voter/me` | `{id, email}`, or `401` when signed out |
| GET | `/auth/voter/csrf` | `{csrf_token}` |
| POST | `/auth/voter/logout` | `{status}` |
| GET | `/voter/voting/eligibility?category_id=` | `{can_vote, reason, next_eligible_at_utc, timezone}`. Reasons the site displays: `cooldown`, `paused`, `not_open`, `closed`, `voter_inactive`. |
| POST | `/voter/voting/votes` | Body `{category_id, nominee_id}`, headers `X-CSRF-Token` and `Idempotency-Key`. Returns `201 {vote_id, cast_at_utc, confirmation_url}`. Returns `409` when not eligible (with `next_eligible_at_utc`) and `429` when rate limited. Replaying the same key returns the original result. |
| GET | `/voter/voting/confirmation/{vote_id}` | `{vote_id, cast_at_utc, category_id, category, nominee_id, nominee}` (the signed-in voter's own vote only) |

The backend alone enforces the rule of one vote per voter, per category, per rolling 24 hours. The website only displays what the backend says.
