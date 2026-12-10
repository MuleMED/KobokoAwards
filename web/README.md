# KEA website and admin console

One Next.js 16 app (App Router, React 19, TypeScript, Tailwind, TanStack Query) for the Koboko Entertainment & Media Awards:

- **Public website** at `/`.
- **Standalone vote page** at `/vote`. It has no site navbar.
- **Admin console** at `/admin`. The navbar's Member Login link opens it.

All data comes from the Go backend in [`../api`](../api/README.md) (PostgreSQL). The browser calls it at `/api/v1` on this site, and `next.config.ts` forwards those requests to `API_ORIGIN`, so cookies stay first-party and no CORS is needed. The public endpoints are in [API_CONTRACT.md](API_CONTRACT.md) and the admin endpoints in [ADMIN_API_CONTRACT.md](ADMIN_API_CONTRACT.md).

Everything uses one typeface, Poppins, loaded once in `app/layout.tsx`.

## Run it
```bash
npm install
cp .env.example .env.local   # backend mode: talks to the API on API_ORIGIN
npm run api                  # the Go API on :8080 (see ../api/README.md for its .env)
npm run dev                  # website http://localhost:3100, admin http://localhost:3100/admin
```
To work without the backend, set `NEXT_PUBLIC_USE_MOCK_API=true` (demo data in the browser, below).

## Modes
**Mock mode** (`NEXT_PUBLIC_USE_MOCK_API=true`): the website and the admin share one demo store, `mocks/store.ts`.
- **It's all connected.** The store is kept in this browser's localStorage, so an admin change shows on the website: a new nominee, paused voting, a published post, a sponsor or a social link. Votes cast on `/vote` show in the admin dashboard, voters and results.
- **Admin sign-in.** Use `superadmin@example.invalid` (Super Admin) or `admin@example.invalid` (Admin) with the demo password `MOCK_ADMIN_PASSWORD` from `mocks/store.ts`.
- **Voter sign-in.** "Continue with Google" signs in a demo voter for the tab, and the 24-hour cooldown per category is imitated.
- **Resetting.** Admin → Settings → Danger Zone → **Reset demo data** puts the fixtures back.
- **What's not in the store.** FAQs, events, gallery and the legal pages are not managed by the admin yet. They come from `mocks/fixtures.json`.
- **Nothing leaves the browser.** A banner on every page says it is demo data.

**Backend mode** (`NEXT_PUBLIC_USE_MOCK_API=false`, the default): `NEXT_PUBLIC_API_BASE_URL=/api/v1` and `API_ORIGIN` = where the Go API listens. A fresh database has no vote pages: sign in to `/admin` and the console asks for the first one. Admins who are invited or reset their password set it at `/admin/reset-password`.

## Where things are
| Path | What |
|---|---|
| `app/(public)/` | Website pages and `globals.css` (public styles) |
| `app/(public)/vote/` | The standalone vote page and its `vote.css` |
| `app/admin/` | Admin console: `login/`, signed-in pages in `(console)/`, `admin.css` |
| `components/` | Website UI: `public-shell.tsx` holds the two-tier navbar and footer |
| `components/admin/` | Admin UI: the shell (sidebar and top bar), charts, post editor, `ui/` |
| `lib/api.ts` | The only place the website calls the backend |
| `lib/public-api.ts`, `lib/voting-api.ts` | Typed website clients |
| `lib/admin/` | Admin client, types, hooks and formatting |
| `mocks/` | Demo mode: `store.ts` (shared data), `handler.ts` (website), `admin-handler.ts` (admin) |
| `tailwind.config.ts`, `tailwind.admin.config.ts` | Website and admin themes; each stylesheet loads its own |

Links between the website and the admin are plain `<a>` tags, so each side loads with only its own stylesheet.

## Navbar
- **Utility strip.** It shows "KEA {year}" and "KEA Foundation", with social icons on the right.
  - The year comes from the active edition, `/public/editions`.
  - An icon only appears once its link is set. Set links in Admin → Settings → General → Website links.
- **Main bar.**
  - On the left: the logo, then ABOUT, RECOGNISE (dropdown), NEWS and MORE (dropdown).
  - On the right: Member Login (a plain text link) and the gold WhatsApp Channel button.
  - The bar sticks to the top of the page.

## Admin pages
| Route | What it does |
|---|---|
| `/admin/login` | Sign in and request a password reset |
| `/admin/dashboard` | Totals, votes per hour, share links |
| `/admin/manage` | Categories and nominees: add, edit, reorder, delete, import/export JSON, publish |
| `/admin/voters` | Voter directory: search, flag, block, export CSV |
| `/admin/results` | List, pie, bar and table views; print, CSV, full-screen presenter, publish winners |
| `/admin/nominations` | Turn public nominations on or off; approve or decline submissions |
| `/admin/sponsors` | Add, edit, hide, reorder and delete sponsors |
| `/admin/content` | News, journal and announcements with a Markdown editor |
| `/admin/settings` | General and website links, administrators, appearance, danger zone |
| `/admin/account` | Your profile photo, details and password |

## Checks
```bash
npm run typecheck && npm run lint && npm run build && npm run test:e2e
```
The e2e tests start their own server on port 3101 and fake every backend response in the browser.

## Known gaps
- **Nomination form.** There is no public nomination form page yet. The admin's "Copy Nomination Form Link" points to `/nominate`.
- **Publishing in demo mode.** The website shows the admin's live data, and "Publish changes" only clears the flag. The real backend decides what is published.
- **Access control.** The backend enforces it. The console hides Super Admin actions from other admins, but that is a convenience, not security.
