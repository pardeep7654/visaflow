# Setup

## Prerequisites

- Node.js **22.12+** (Node 24 LTS also works)
- PostgreSQL **15+** (developed against 18)
- npm 10+

## 1. Install

```bash
npm install          # also runs `prisma generate`
```

## 2. Database

Create a dedicated, non-superuser role and two databases: one for the app and one for tests. In `psql` as a superuser:

```sql
CREATE ROLE visaflow LOGIN CREATEDB PASSWORD 'choose-a-strong-password';
CREATE DATABASE visaflow OWNER visaflow;
CREATE DATABASE visaflow_test OWNER visaflow;
```

`CREATEDB` lets `prisma migrate dev` create its temporary shadow database.

On Windows, `psql` is at `C:\Program Files\PostgreSQL\18\bin\psql.exe -U postgres -h localhost`.

## 3. Environment

```bash
cp .env.example .env
```

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | URL-encode special characters in the password (`@` → `%40`, `#` → `%23`) |
| `TEST_DATABASE_URL` | for tests | Separate database. **It is wiped by the tests.** |
| `AUTH_SECRET` | yes | `npx auth secret` or `openssl rand -base64 32` |
| `AUTH_TRUST_HOST` | self-hosted | `true` when not on Vercel |
| `APP_URL` | yes | Public base URL used in email links |
| `RESEND_API_KEY` | production | Without it in development, emails are printed to the server console |
| `EMAIL_FROM` | production | A sender on a domain verified in Resend |
| `SEED_DEMO` | no | `true` creates a demo agency (never in production) |

## 4. Migrate and seed

```bash
npm run db:deploy     # applies prisma/migrations
npm run db:seed       # creates the STARTER / PROFESSIONAL / BUSINESS plans
```

Onboarding needs the plan catalogue. Without it, agency creation fails with a clear error.

## 5. Run

```bash
npm run dev           # http://localhost:3000
```

Try it: go to **/register**, copy the verification link from the server console (the "DEV EMAIL" block), verify, sign in, and create your agency.

## 6. Tests

```bash
npm test              # unit + integration
npm run test:e2e      # first time: npx playwright install chromium
```

- Integration tests run `prisma migrate deploy` against `TEST_DATABASE_URL` and truncate tables between tests. If the database is unreachable they are **reported as skipped**, not passed.
- E2E tests start `next dev` on port 3100 against `TEST_DATABASE_URL`. Their global setup migrates and seeds that database automatically. Emails go to `test-results/mail-outbox/`.
- If `npx playwright install chromium` can't download (slow or blocked network), use an installed browser instead: `E2E_BROWSER_CHANNEL=chrome npm run test:e2e` (or `msedge`).

## Deployment (Vercel + managed Postgres)

1. Provision PostgreSQL (Neon, Supabase, RDS…). Use a pooled connection string for the app.
2. Set every variable above in Vercel (Production and Preview). Set `APP_URL` to the real domain.
3. Build command: `prisma migrate deploy && next build` (or run migrations from CI before deploying).
4. Run `npm run db:seed` once against production to create the plan catalogue. This is idempotent and does not overwrite edited plans.
5. Verify `GET /api/health` returns `{"status":"ok"}`.

The Redis worker service (BullMQ) is introduced in Phase 6.

## Backup and recovery

- Turn on the provider's automated daily backups and point-in-time recovery (at least 7 days retention).
- Before every migration in production, take a manual snapshot.
- Test a restore into a staging database every quarter.
- Document storage (Phase 4) uses a private S3 bucket with versioning turned on.
