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
| `PII_ENCRYPTION_KEY` | yes (prod) | Encrypts passport numbers and WhatsApp credentials. See "PII encryption key" below |
| `PII_ENCRYPTION_PREVIOUS_KEYS` | rotation only | Old keys, decrypt-only |
| `SEED_DEMO` | no | `true` creates a demo agency (never in production) |
| `STORAGE_DRIVER` | yes (prod: `s3`) | `local` for development (refused in production) or `s3`. See "Document storage" below |
| `STORAGE_LOCAL_DIR` | no | Local driver folder; default `<OS temp>/visaflow-storage`. Keep it outside the project |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | with `s3` | Private bucket and an access key limited to it |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | R2 / MinIO | Endpoint for S3-compatible services; empty for AWS |
| `CRON_SECRET` | with cron | Bearer secret (≥ 16 chars) for `/api/cron/notifications`; empty disables the endpoint. Not needed with `npm run worker` |
| `WHATSAPP_SEND_ENABLED` | no | `true` allows real WhatsApp sends; default `false` (deliveries are skipped). See "Notifications, reminders & WhatsApp" |
| `ANTHROPIC_API_KEY` | for AI | Claude API key for the AI assistant. Empty = AI unavailable (the rest of the app works). See "AI assistant & automation" |
| `AI_MODEL` | no | Claude model id; default `claude-opus-5-5` |
| `WHATSAPP_API_BASE_URL`, `WHATSAPP_API_VERSION` | no | Default `https://graph.facebook.com` and `v21.0` |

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
- WhatsApp uses the real Cloud API adapter against a local mock of the Graph API on port 3197 (`tests/e2e/mock-whatsapp-server.ts`, port 3197 must be free); notifications are processed by calling `/api/cron/notifications` with the E2E `CRON_SECRET`. Integration tests inject a mock `fetch`. No test ever sends real email or WhatsApp messages.
- AI uses the real Anthropic SDK against a local mock of the Messages API on port 3196 (`tests/e2e/mock-anthropic-server.ts`, via `ANTHROPIC_BASE_URL`); request bodies go to `<OS temp>/visaflow-e2e/ai-outbox/` so the spec can check that contact details are never sent. Integration tests inject a fake provider. No test ever calls the real Claude API.
- If `npx playwright install chromium` can't download (slow or blocked network), use an installed browser instead: `E2E_BROWSER_CHANNEL=chrome npm run test:e2e` (or `msedge`).

## Deployment (Vercel + managed Postgres)

1. Provision PostgreSQL (Neon, Supabase, RDS…). Use a pooled connection string for the app.
2. Set every variable above in Vercel (Production and Preview). Set `APP_URL` to the real domain.
3. Build command: `prisma migrate deploy && next build` (or run migrations from CI before deploying).
4. Run `npm run db:seed` against production to create or update the plan catalogue. It's idempotent. Prices and limits are set to `src/lib/billing/catalogue.ts`, overwriting manual edits; Razorpay plan ids are left untouched.
5. Verify `GET /api/health` returns `{"status":"ok"}`.

Background jobs (notifications and reminders) need no extra infrastructure — see "Notifications, reminders & WhatsApp" below for the cron or worker setup.

## Notifications, reminders & WhatsApp (Phase 6)

Business events (task assigned, application status changed, invoice issued, …) and the reminder scan write **delivery rows** to PostgreSQL in the same transaction as the business change. A background runner sends them (in-app, email via Resend, WhatsApp via the Cloud API) with retries and exponential backoff (30 s doubling, capped at 6 h, 5 attempts). Nothing is sent inside a user's request, so a slow or failing provider never blocks the CRM.

**Run the background processor — pick one:**

- **Cron (serverless, e.g. Vercel):** set `CRON_SECRET` (≥ 16 chars) and call `POST /api/cron/notifications` with `Authorization: Bearer <CRON_SECRET>` every 1–5 minutes. Each call runs the reminder scan and processes due deliveries for up to ~50 s. Vercel Cron sends this header automatically when `CRON_SECRET` is set; add to `vercel.json`:
  ```json
  { "crons": [{ "path": "/api/cron/notifications", "schedule": "*/5 * * * *" }] }
  ```
  (Vercel Hobby only allows daily crons — use an external scheduler such as cron-job.org or GitHub Actions on that plan.)
- **Long-running worker (VM / container):** `npm run worker` — processes deliveries every 10 s and scans reminders every 5 min; stops cleanly on SIGINT/SIGTERM. Run it under a process manager (systemd, pm2). Several workers can run at once (rows are claimed with `FOR UPDATE SKIP LOCKED`).

Without either, notifications stay queued (visible in Settings → Delivery log) and are sent once a runner starts. In development, run `npm run worker` in a second terminal.

**Agency settings** (owner/admin, Settings → Notifications): team channels, client email/WhatsApp, reminder timings (task and follow-up lead time, document-expiry and application-deadline thresholds in days, missing-document interval), email sender name and reply-to. Each member chooses channels per category under **Notifications → Preferences**. Reminders use Asia/Kolkata dates and are never sent twice for the same event/threshold; a reminder is re-checked just before sending and skipped if the task was completed, the follow-up cancelled, the application submitted, etc.

**Clients** only receive messages when the agency enabled the client channel **and** the client has an active consent record of that type (Lead/Student → Consent tab). Replying **STOP** (also "unsubscribe", "opt out", "band karo", …) on WhatsApp withdraws WhatsApp consent automatically and cancels queued WhatsApp messages.

### Connecting the WhatsApp Business Platform (Cloud API)

VisaFlow uses only Meta's official Cloud API — no unofficial automation. Each agency connects its own number:

1. **Meta Business account** — at business.facebook.com, complete business verification (needed for higher messaging limits and a display name).
2. **Meta app** — at developers.facebook.com → My Apps → Create app → type **Business** → add the **WhatsApp** product. Note the **App secret** (App settings → Basic).
3. **Phone number** — WhatsApp → API Setup: add and verify the agency's number (it must not be active on the WhatsApp or WhatsApp Business *app*). Note the **Phone number ID** and **WhatsApp Business Account ID**.
4. **Permanent access token** — Business settings → Users → System users → Add (Admin) → Assign assets: the app and the WhatsApp account (full control) → Generate token with `whatsapp_business_messaging` and `whatsapp_business_management`, no expiry. (The 24-hour token on the API Setup page is for testing only.)
5. **VisaFlow** — Settings → WhatsApp: enter the Phone number ID, WABA ID, access token and app secret, tick **Enabled**, and save. Copy the **verify token** shown once (it is stored only as a hash; tick "Generate a new webhook verify token" to replace it) and the **Webhook URL**.
6. **Webhook** — Meta app → WhatsApp → Configuration → Webhook → Edit: paste the Webhook URL and verify token → Verify and save; then **subscribe to the `messages` field**. VisaFlow shows "Verified by Meta" and the time of the last event. Every POST is checked against the `X-Hub-Signature-256` signature made with your app secret.
7. **Templates** — WhatsApp Manager → Message templates: create **Utility** templates (business-initiated messages must use approved templates) and wait for approval. Example *application_update* (English): `Hello {{1}}, your application {{2}} is now: {{3}}. Your counsellor will contact you with the next steps.`
8. **Map templates** — Settings → WhatsApp → Map a template: choose what it's used for, the exact template name and language, and the VisaFlow variables in the order of `{{1}}, {{2}}, …` (e.g. `client_name, reference, status`). Unmapped purposes are simply not sent on WhatsApp.
9. **Turn it on** — Settings → Notifications: enable WhatsApp and "WhatsApp clients". On the server, set `WHATSAPP_SEND_ENABLED=true` — until then every WhatsApp delivery is skipped with "sending disabled" (safe for staging).

Credentials are encrypted with `PII_ENCRYPTION_KEY` (AES-256-GCM, bound to the agency) and never displayed again — only the token's last 4 characters. `scripts/rotate-pii-key.ts` re-encrypts them during a key rotation. Failed and skipped deliveries, retries, webhook status and consent/opt-out records are in Settings → **Delivery log** (admins can retry failed messages or cancel queued ones). Meta's own rules still apply: messaging tiers/limits, template quality ratings, and the 24-hour customer-service window for free-form replies (VisaFlow only sends templates).

## AI assistant & automation (Phase 7)

**Automation rules** work on every plan with no extra setup: Settings → **Automation** (needs `automation:manage`, given to owners and admins). They run in the same background cycle as notifications (`/api/cron/notifications` or `npm run worker`), so a scheduler must be running.

**AI assistant** (Growth and Pro plans) uses Claude through the official Anthropic SDK:

1. **Credentials** — on your own machine, the simplest is `ant auth login` (browser sign-in to a Claude Console account; the SDK picks it up). For servers, create an API key in the Claude Console and set `ANTHROPIC_API_KEY`. Optionally set `AI_MODEL` (default `claude-opus-5-5`). If you use Claude Code and it warns that its own `/login` is expiring, run `/login` first.
2. **Opt in** — the agency **owner** opens Settings → **AI assistant**, reads the data notice, ticks the acceptance box and saves. AI is off until then; if the notice text changes (`AI_DATA_NOTICE_VERSION`), the owner must accept it again. Document reading is a separate switch only the owner can turn on.
3. **What is sent** — allow-listed record fields, statuses and recent notes/follow-ups. Phone numbers, email addresses, passport/Aadhaar/PAN and other ID numbers are replaced with placeholders before sending; contact fields are never included. Document reading sends the selected passport or English-test file itself (images up to 5 MB, PDFs).
4. **Caps** — each plan has a monthly token allowance (Growth 1,000,000; Pro 3,000,000; resets on the 1st, India time), plus a per-member limit of 30 requests per 10 minutes. Every request is logged (who, feature, tokens, outcome — never the content) in Settings → AI assistant.
5. **Review** — everything the AI returns is a suggestion. Staff apply a priority, copy a draft, or confirm extracted details before anything is saved; passport numbers are always typed by staff.

Server-side refusal fallbacks (the `server-side-fallback-2026-07-01` beta with `fallbacks: "default"`) are enabled: if the model declines a request, the API retries it once on a fallback model, and a refusal that persists is shown to the user as "The AI declined this request".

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

**Abandoned uploads:** uploads that were started but never completed are removed by `npm run storage:purge-abandoned` (default: older than 24 h; `-- --hours=48` to change). Run it daily (cron / scheduled task); it is not yet part of the Phase 6 notification runner.

**Not yet:** virus scanning of uploads is planned for the Phase 8 security audit. Until then only the file-type and size checks above apply — staff should open files from unknown senders with care.

## PII encryption key: setup & rotation

Passport numbers and each agency's WhatsApp Cloud API credentials (access token, app secret) are encrypted in the application (AES-256-GCM) before they reach the database. The key comes **only** from the environment.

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
   The script covers passports and WhatsApp credentials.
4. When the dry run reports 0 for both, remove the old key from `PII_ENCRYPTION_PREVIOUS_KEYS` and deploy.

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
