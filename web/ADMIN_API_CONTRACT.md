# KEA admin console: backend API contract

Implemented by the Go backend in `../api`. Same base URL and conventions as `API_CONTRACT.md`: JSON, UTC ISO-8601 times (shown in EAT), lists as `{items,total,limit,offset}` with `?limit=&offset=`, errors as `{error:{code,message}}`.
Types for every request and response are in `lib/types.ts`; `mocks/handler.ts` is a working reference implementation.

## Security requirements (backend)
- Admin session is an **HttpOnly, Secure, SameSite cookie**. Every request sends `credentials: include`.
- Every non-GET request sends `X-CSRF-Token` from `GET /auth/admin/csrf` → `{csrf_token}`. On a bad token return `403 {error:{code:"csrf"}}`.
- `401` on any `/admin/*` route when signed out (the console sends the user to `/login`). `403` when the role is not allowed.
- Roles: `super_admin` (exactly one, cannot be deleted) and `admin`. Only `super_admin` may create or delete admins and delete a vote page.
- Rate-limit `POST /auth/admin/login` and `POST /auth/admin/password-reset`. Password reset always answers `200` so it does not reveal which emails exist.
- Uploads: accept PNG, JPEG, WebP up to 5 MB, check the real file type, re-encode or strip metadata, serve from a separate origin or with `Content-Disposition`/`nosniff`.
- Voter email addresses are personal data: only `/admin/editions/{e}/voters` returns them, never public endpoints. Log admin actions for audit.

## Session and account
| Method | Path | Body → Returns |
|---|---|---|
| GET | `/auth/admin/csrf` | → `{csrf_token}` |
| POST | `/auth/admin/login` | `{email,password}` → `Admin` (sets cookie); `401 invalid_credentials` |
| POST | `/auth/admin/logout` | → `204` |
| POST | `/auth/admin/password-reset` | `{email}` → `{status}`. Emails a one-hour link to `{site}/admin/reset-password?token=…` |
| POST | `/auth/admin/password-reset/confirm` | `{token,new_password}` → `{status}`; `400 invalid_token \| weak_password`. Also used by invitation links (valid 7 days). Signs the admin out everywhere. |
| GET | `/auth/admin/me` | → `Admin` |
| PATCH | `/admin/account` | `{name?,username?,email?,phone?,avatar_url?}` → `Admin`; `409 email_taken` |
| POST | `/admin/account/password` | `{current_password,new_password}` → `204`; `400 wrong_password \| weak_password` (min 12 chars) |
| POST | `/admin/uploads` | multipart `file` → `201 {url}`; `413 too_large` |

## Vote pages (editions)
| Method | Path | Body → Returns |
|---|---|---|
| GET | `/admin/editions` | → list of `Edition` |
| POST | `/admin/editions` | `{name, slug, year, description?, voting_opens_at_utc?, voting_closes_at_utc?}` → `201 Edition`. Starts `voting_state:"scheduled"`, unpublished, no categories. `409 slug_taken` if another vote page uses the slug. A fresh install has no vote pages; the admin console asks for the first one. |
| PATCH | `/admin/editions/{e}` | `EditionUpdate` → `Edition` |
| DELETE | `/admin/editions/{e}` | → `204` (super admin only; deletes categories, nominees, ballots) |
| POST | `/admin/editions/{e}/voting` | `{state:"open"\|"paused"\|"closed"}` → `Edition`. Closing freezes tallies. |
| POST | `/admin/editions/{e}/publish` | → `Edition` (`published_at_utc` set, `has_unpublished_changes=false`). Category/nominee/sponsor edits set `has_unpublished_changes=true` and only reach the public endpoints after publish. |
| GET | `/admin/editions/{e}/stats` | → `Stats` (`votes_by_hour`: last 15 whole hours) |

## Categories and nominees
| Method | Path | Body → Returns |
|---|---|---|
| GET/POST | `/admin/editions/{e}/categories` | POST `{name,description?,nominee_kind}` → `Category` |
| PATCH/DELETE | `/admin/categories/{id}` | DELETE also removes its nominees and votes |
| GET | `/admin/editions/{e}/nominees` | → list of `Nominee` (all categories) |
| POST | `/admin/categories/{id}/nominees` | `NomineeInput` → `Nominee` |
| PUT | `/admin/categories/{id}/nominees/order` | `{ids:[...]}` → `204` |
| PATCH/DELETE | `/admin/nominees/{id}` | |

## Voters, results, nominations
| Method | Path | Body → Returns |
|---|---|---|
| GET | `/admin/editions/{e}/voters` | `?limit=` (≤500, default 100) `&cursor=` `&filter=all\|active\|flagged\|blocked` `&q=` (start of the email) → `{items: Voter[], next_cursor: string\|null, counts?}`. Newest activity first; pass `next_cursor` back for the next page. `counts` (`{all,active,flagged,blocked}`) comes with the first page only. |
| GET | `/admin/editions/{e}/voters/export` | Same filters → the voter log as CSV, streamed. Audited as `voters.export`. |
| POST | `/admin/voters/{id}/invalidate-votes` | Super Admin. `{reason, password, edition_id?}` → `{invalidated}`. Votes are kept, marked invalid, and no longer counted. |
| PATCH | `/admin/voters/{id}` | `{status?:"active"\|"blocked", flagged?}` → `Voter`. Blocked voters get eligibility reason `voter_inactive`. |
| GET | `/admin/editions/{e}/results` | → `Results` (live counts, admin only) |
| POST | `/admin/editions/{e}/winners/publish` | → `Edition` (`winners_published=true`; fills the public `/winners` endpoint) |
| GET | `/admin/editions/{e}/nomination-submissions?status=pending` | → list of `NominationSubmission` |
| POST | `/admin/nomination-submissions/{id}/approve` \| `/decline` | → `NominationSubmission`. Approve creates the nominee. |

## Sponsors and posts
| Method | Path | Body → Returns |
|---|---|---|
| GET/POST | `/admin/editions/{e}/sponsors` | POST `SponsorInput` → `Sponsor` |
| PUT | `/admin/editions/{e}/sponsors/order` | `{ids}` → `204` |
| PATCH/DELETE | `/admin/sponsors/{id}` | |
| GET/POST | `/admin/editions/{e}/posts` | POST `PostInput` → `Post` (slug made from title if empty, unique per edition) |
| GET/PATCH/DELETE | `/admin/posts/{id}` | Body is Markdown. `scheduled` posts go live at `publish_at_utc`. |

## Administrators
| Method | Path | Body → Returns |
|---|---|---|
| GET | `/admin/admins` | → list of `Admin` |
| POST | `/admin/admins` | `{name,email}` → `Admin` with `status:"invited"`; backend emails a set-password link. Super admin only. |
| DELETE | `/admin/admins/{id}` | → `204`. Super admin only; `403 protected` for the super admin. |

## Website links

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/site-profile` | `{instagram_url, facebook_url, tiktok_url, x_url, youtube_url, whatsapp_channel_url}`. Empty string means not set. |
| PATCH | `/admin/site-profile` | Any of those fields. Each must be empty or an `http(s)` URL. The public site reads them from `GET /public/content` as the `public.profile` record, which drives the navbar's social icons and WhatsApp Channel button. |

The public voting status (`GET /public/voting/status`) may also include the edition's `description` and `logo_url`. The standalone vote page shows the description in its hero.
