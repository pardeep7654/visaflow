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
| `PII_ENCRYPTION_KEY` | yes (prod) | Encrypts passport numbers. See "PII encryption key" below |
| `PII_ENCRYPTION_PREVIOUS_KEYS` | rotation only | Old keys, decrypt-only |
| `SEED_DEMO` | no | `true` creates a demo agency (never in production) |
| `STORAGE_DRIVER` | yes (prod: `s3`) | `local` for development (refused in production) or `s3`. See "Document storage" below |
| `STORAGE_LOCAL_DIR` | no | Local driver folder; default `<OS temp>/visaflow-storage`. Keep it outside the project |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | with `s3` | Private bucket and an access key limited to it |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | R2 / MinIO | Endpoint for S3-compatible services; empty for AWS |

## 4. Migrate and seed

```bash
npm run db:deploy     # applies prisma/migrations
npm run db:seed       # creates/updates the STARTER / GROWTH / PRO plans (idempotent)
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
- E2E tests run against a **production build**: Playwright runs `npm run build` and then `next start` on port 3100, against `TEST_DATABASE_URL` (a dev server's hot reload caused flaky reload loops under Playwright). The first run takes a few minutes while it builds. Each run starts fresh servers, so ports 3100, 3198 and 3199 must be free. Global setup migrates and seeds the test database automatically.
- Email goes through the real Resend SDK, pointed (via `RESEND_BASE_URL`) at a local mock of the Resend API on port 3199 (`tests/e2e/mock-email-server.ts`). Messages and all Playwright output (traces, screenshots) go to `<OS temp>/visaflow-e2e/`. E2E exercises the same email code path as production.
- Documents use the real S3 driver against a local S3-compatible mock on port 3198 (`tests/e2e/mock-s3-server.ts`): the browser uploads directly with presigned URLs, exactly as in production. Integration tests use the local driver (files under `<OS temp>/visaflow-storage-test`) and one test runs the S3 driver against the same mock.
- Keep the computer awake during a run: if Windows enters sleep or Modern Standby, the browser and network are suspended and tests fail with timeouts or `ERR_NETWORK_IO_SUSPENDED`.
- If `npx playwright install chromium` can't download (slow or blocked network), use an installed browser instead: `E2E_BROWSER_CHANNEL=chrome npm run test:e2e` (or `msedge`).

## Deployment (Vercel + managed Postgres)

1. Provision PostgreSQL (Neon, Supabase, RDS…). Use a pooled connection string for the app.
2. Set every variable above in Vercel (Production and Preview). Set `APP_URL` to the real domain.
3. Build command: `prisma migrate deploy && next build` (or run migrations from CI before deploying).
4. Run `npm run db:seed` against production to create or update the plan catalogue. It's idempotent. Prices and limits are set to `src/lib/billing/catalogue.ts`, overwriting manual edits; Razorpay plan ids are left untouched.
5. Verify `GET /api/health` returns `{"status":"ok"}`.

The Redis worker service (BullMQ) is introduced in Phase 6.

## Finance setup (Phase 5)

Invoices are part of the Growth and Pro plans. Before the first invoice, an owner/admin opens **Settings → Finance** and:
1. Chooses the agency's **GST registration status** explicitly ("Registered" needs the GSTIN in the agency profile). VisaFlow never infers it.
2. Sets the **document heading** (e.g. "Tax Invoice", "Invoice", "Bill of Supply"), number prefixes (1–4 characters → `INV/26-27/0001`), payment terms, bank/UPI details and footer.
3. Adds **services** with their SAC codes and GST rates (there is no default rate).
4. Ticks the confirmation that the agency's **accountant has reviewed** the setup. This is recorded and audited.

VisaFlow performs the arithmetic from these settings (CGST+SGST within the agency's state, IGST otherwise, none when not registered). It is not tax advice — invoice format and rates must be confirmed by the agency's accountant. Changing settings affects new invoices only; issued invoices keep their snapshot and can only be voided and reissued.

## Document storage (Phase 4)

Client documents (passports, transcripts, bank statements…) live in a **private** S3-compatible bucket. The app never exposes bucket URLs: after checking permissions and record scope it issues signed URLs that expire after **5 minutes** (uploads) or **60 seconds** (viewing/downloading). Browsers upload straight to the bucket; the app then checks the stored size and the file's real type (from its bytes) before the version becomes current. Accepted: PDF, JPG, PNG, WebP (previewable) and Word `.docx` (download only), up to 10 MB. Storage keys contain only ids, never names or file names.

**Development:** nothing to set up — `STORAGE_DRIVER=local` stores files under `<OS temp>/visaflow-storage` and serves them through signed, expiring links at `/api/storage/local`. This driver is refused in production.

**Production (AWS S3 or Cloudflare R2):**
1. Create a bucket in a region close to your users (e.g. `ap-south-1` Mumbai). **Block all public access.** Turn on default encryption (SSE-S3) and **versioning** (backups, protection from accidental deletes).
2. Add a CORS rule so browsers on your domain can upload directly:
   ```json
   [{ "AllowedOrigins": ["https://app.yourdomain.com"], "AllowedMethods": ["PUT", "GET"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3000 }]
   ```
3. Create an access key (IAM user or R2 API token) limited to this bucket with `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` only.
4. Set `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION` (`auto` for R2), `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and, for R2, `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`.
5. Optional lifecycle rule: expire non-current object versions after 90 days.

**Quota:** each plan's storage limit (`maxStorageMb`) counts completed files plus uploads started in the last hour. Deleted documents are soft-deleted and still count until purged (they stay recoverable and in the audit trail).

**Abandoned uploads:** uploads that were started but never completed are removed by `npm run storage:purge-abandoned` (default: older than 24 h; `-- --hours=48` to change). Run it daily (cron / scheduled task) until background jobs arrive in Phase 6.

**Not yet:** virus scanning of uploads is planned for the Phase 8 security audit. Until then only the file-type and size checks above apply — staff should open files from unknown senders with care.

## PII encryption key: setup & rotation

Passport numbers are encrypted in the application (AES-256-GCM) before they reach the database. The key comes **only** from the environment.

**Setup (every environment):**

```bash
node -e "console.log('v1:'+require('crypto').randomBytes(32).toString('base64'))"
```

Set the output as `PII_ENCRYPTION_KEY` (format `v<version>:<base64 32-byte key>`). In production the app refuses to start without it.
- Store it in your secret manager (e.g. Vercel encrypted env vars), never in Git.
- **Back it up separately from database backups.** Without the key, stored passport numbers can't be recovered, and a database backup alone can't expose them.
- Use a **different key** per environment (dev / staging / production).

**Rotation** (e.g. yearly, when a staff member with key access leaves, or if exposure is suspected):
1. Generate a new key with a **higher version**, e.g. `v2:<base64>`.
2. Set `PII_ENCRYPTION_KEY=v2:…` and move the old key to `PII_ENCRYPTION_PREVIOUS_KEYS=v1:…` (comma-separate several). Deploy. New writes use v2, and v1 values stay readable.
3. Re-encrypt existing records with the script, which processes batches in transactions and never prints decrypted values:
   ```bash
   npx tsx scripts/rotate-pii-key.ts --dry-run   # how many records use an old key
   npx tsx scripts/rotate-pii-key.ts             # re-encrypt to the current key
   ```
4. When the dry run reports 0, remove the old key from `PII_ENCRYPTION_PREVIOUS_KEYS` and deploy.

If the script reports failures, those rows were left untouched (it reports ids only). Usually this means an old key is missing from `PII_ENCRYPTION_PREVIOUS_KEYS`.

## Production hardening: separate runtime database role (recommended)

Today the app connects as `visaflow`, which **owns** the tables. RLS applies to it (the migrations use `FORCE ROW LEVEL SECURITY`) and it has no `SUPERUSER` or `BYPASSRLS`. But as owner it *could* disable RLS if an attacker ever achieved arbitrary SQL execution. Before production, give the app a non-owner role that can only read and write data. Run as a superuser:

```sql
CREATE ROLE visaflow_app LOGIN PASSWORD 'generate-a-strong-password'
  NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE visaflow TO visaflow_app;
GRANT USAGE ON SCHEMA public TO visaflow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO visaflow_app;
REVOKE ALL ON TABLE public."_prisma_migrations" FROM visaflow_app;
GRANT EXECUTE ON FUNCTION public.app_rls_allows(uuid) TO visaflow_app;
-- Tables created by future migrations (run by the owner) get the same grants:
ALTER DEFAULT PRIVILEGES FOR ROLE visaflow IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO visaflow_app;
```

Then point the **app's** `DATABASE_URL` at `visaflow_app`, and run `prisma migrate deploy` with the owner's URL (CI/deploy step only). In production, also remove `CREATEDB` from the owner role; it's only needed for `prisma migrate dev`'s shadow database in development.

## Backup and recovery

- Turn on the provider's automated daily backups and point-in-time recovery (at least 7 days retention).
- Before every migration in production, take a manual snapshot.
- Test a restore into a staging database every quarter.
- Document storage (Phase 4) uses a private S3 bucket with versioning turned on.
