# Koboko Entertainment Awards

| Folder | What |
|---|---|
| [`web/`](web/README.md) | The website, the standalone vote pages and the admin console (Next.js) |
| [`api/`](api/README.md) | The backend: Go and PostgreSQL |

Local development: start PostgreSQL, then `go run .` in `api/` and `npm run dev` in `web/`. Open http://localhost:3100 (website) and http://localhost:3100/admin (admin).

## Run everything with Docker

PostgreSQL, the API and the website each run in their own container. The database and uploaded images are kept in Docker volumes.

```bash
cp .env.docker.example .env     # then set POSTGRES_PASSWORD and the super admin email/password
docker compose up -d --build
```

Website: http://localhost:3100 · Admin: http://localhost:3100/admin. The browser only talks to the website. The website forwards `/api/v1` to the API container.

- `docker compose logs -f api` shows the API log, including emailed links when SMTP is not set.
- `API=http://localhost:3100 ENV_FILE=../.env api/scripts/smoke-test.sh` tests the whole stack end to end (needs `APP_ENV=development` and `DEV_VOTER_LOGIN=true`).
- `docker compose down` stops it. Add `-v` only if you also want to delete the database and uploads.

`SITE_URL` is baked into the website image, so rebuild (`docker compose up -d --build`) after changing it.
