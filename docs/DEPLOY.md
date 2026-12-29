# Deploy — Small ERP

GitHub Actions (`.github/workflows/deploy-images.yml`) runs `corepack pnpm check` on every push to `main`, then pushes two images to GHCR, tagged `latest` and the commit SHA:

- `ghcr.io/apsolution001/small_erp-api`: Fastify API + Chromium headless shell (PDFs)
- `ghcr.io/apsolution001/small_erp-web`: React build on Nginx, which also proxies `/api` to the API

The VPS runs them with `docker-compose.prod.yml` (web, api, worker, a one-shot `migrate`, PostgreSQL, Redis). The domain, HTTPS (Let's Encrypt) and the outer reverse proxy are the owner's side.

## First run

1. On the VPS, in a folder such as `/opt/small-erp`: copy `docker-compose.prod.yml` and `.env.prod.example` there; rename the example to `.env.prod` and fill it in (`APP_URL`, `BETTER_AUTH_SECRET`, `POSTGRES_PASSWORD`; keep `TRUST_PROXY=1`).
2. If the GHCR packages are private: `docker login ghcr.io` with a token that has `read:packages`.
3. So the short commands below work, export these in the deploy user's shell (e.g. `~/.bashrc`):
   ```bash
   export COMPOSE_FILE=docker-compose.prod.yml COMPOSE_ENV_FILES=.env.prod
   ```
   (or add `--env-file .env.prod -f docker-compose.prod.yml` to every `docker compose` command).
4. `docker compose pull && docker compose up -d`. `migrate` applies the database migrations, then the API, worker and web start. Check: `docker compose ps` (all healthy) and `curl http://127.0.0.1:8080/api/health`.
5. Reverse proxy (owner's Nginx with SSL) → `http://127.0.0.1:8080`, with:
   - `client_max_body_size 6m;` (at least 5 MB: logo and Excel uploads)
   - `proxy_set_header Host $host;`, `X-Forwarded-For $proxy_add_x_forwarded_for;`, `X-Forwarded-Proto $scheme;`

`TRUST_PROXY=1` is right for this setup: the web container's Nginx takes the real client IP from the owner's proxy and passes it to the API as one hop. Without it, every user shares one IP for rate limits and logs.

## Subscription payments (Razorpay)

1. In `.env.prod`, set all three of `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`, or none (online payment off).
2. In the Razorpay dashboard add the webhook `<APP_URL>/api/webhooks/razorpay` with the events `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled` and `subscription.completed`. Its secret is `RAZORPAY_WEBHOOK_SECRET`.
3. Your reverse proxy must pass that request on unchanged: the signature is checked on the exact body.
4. In the Cipherverse panel save the billing settings (seller's GST details) and the email settings.

## Worker

The `worker` service sends billing emails and trial reminders. It has no health check (it serves no port). Check it with `docker compose logs worker --since 1h`.

## Update

```bash
docker compose pull && docker compose up -d
```

This also applies new database migrations (the `migrate` service). A release that adds settings needs the new values from `.env.prod.example` in `.env.prod` first. Copy the new `docker-compose.prod.yml` too when it changed.

Migrations run again on every start (already applied ones are skipped). Roll back or pin a version: set `IMAGE_TAG=<commit sha>` in `.env.prod`, then the same command. Migrations never roll back, so only go back to an image that has the same migrations.

## Admin password reset

```bash
docker compose exec api node dist/scripts/reset-password.js user@example.com
```

## Backup (daily, copied to another machine)

```bash
# Database (custom format)
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > db-$(date +%F).dump
# Uploaded files (the `files` volume)
docker run --rm -v small-erp_files:/data:ro -v "$PWD":/backup alpine tar czf /backup/files-$(date +%F).tgz -C /data .
```

## Restore (into an empty stack)

```bash
docker compose up -d postgres
# The app role is cluster-wide, so pg_dump does not contain it: create it first.
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE ROLE small_erp_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT"'
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < db-YYYY-MM-DD.dump
docker run --rm -v small-erp_files:/data -v "$PWD":/backup alpine sh -c 'tar xzf /backup/files-YYYY-MM-DD.tgz -C /data && chown -R 1000:1000 /data'
docker compose up -d
```

Never run `docker compose down -v`: it deletes the database and files volumes.
