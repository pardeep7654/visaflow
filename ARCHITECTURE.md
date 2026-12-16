# Architecture

## 1. Overview

VisaFlow is a single Next.js application (UI, Server Actions, Route Handlers) backed by PostgreSQL through Prisma. Background work (notifications and reminders, Phase 6; automation rules, Phase 7) is a PostgreSQL outbox processed by a cron-triggered route or a long-running worker (`npm run worker`) that share the same service layer — see ADR-013.

```
Browser ──► proxy.ts (optimistic cookie check only)
        ──► Server Components / Server Actions / Route Handlers
                 │   validate input (Zod)
                 │   getCurrentUser()  ← session re-validated against DB
                 │   requireTenant()   ← verified ACTIVE membership
                 │   requirePermission()
                 ▼
            src/server/services/*   (business rules, transactions, audit)
                 ▼
            src/server/repositories/* → Prisma → PostgreSQL
```

### Layers

| Layer | Location | Responsibility |
|---|---|---|
| Routes / UI | `src/app`, `src/components`, `src/features/*/components` | Rendering only; no business logic |
| Actions | `src/features/*/actions.ts` | Parse input with Zod, resolve identity and tenant, call services, map errors to `ActionResult` |
| Services | `src/server/services` | Business rules, transactions, audit, rate limits |
| Repositories | `src/server/repositories` | Reusable data access (optional where a service query is trivial) |
| Lib | `src/lib` | Auth config, tenant resolution, permissions, validation, security primitives |

## 2. Folder structure

```
prisma/                 schema.prisma, migrations/, seed.ts
prisma.config.ts        Prisma 7 CLI config (datasource URL, seed)
src/
  app/
    (marketing)/        public landing page
    (auth)/             login, register, check-email, verify-email, forgot/reset-password
    onboarding/         create agency
    workspaces/         post-login router + agency picker
    (dashboard)/[agencySlug]/   tenant-scoped app (layout resolves tenant)
    api/auth/[...nextauth]/     Auth.js handlers
    api/health/         readiness probe
    api/cron/notifications/      notification runner (Bearer CRON_SECRET)
    api/webhooks/whatsapp/[key]/ WhatsApp Cloud API webhook (signed)
  components/{ui,layout,shared,brand}
  features/{auth,agencies}/{actions.ts,components/}
  generated/prisma/     Prisma client (generated, git-ignored)
  hooks/                use-server-form (RHF ↔ Server Action bridge)
  lib/                  auth, tenant, permissions, prisma, env, logger, security/, validations/
  server/{auth,actions,services,repositories,notifications}
  proxy.ts
tests/{unit,integration,e2e}
```

## 3. Data model (Phases 1–2)

| Group | Models |
|---|---|
| Identity | `User`, `Session`, `VerificationToken` |
| Tenancy | `Agency`, `AgencyLogo`, `Branch`, `Membership`, `Invitation`, `AgencyRolePolicy` |
| Billing | `Plan`, `Subscription`, `SubscriptionEvent`, `UsageRecord` |
| Security | `AuditLog`, `RateLimitBucket` |

Migrations: `20261118000000_init`, `20261125000001_plan_catalogue_brochure` (non-destructive enum/column renames), `20261125000002_agency_team_management` (additive), `20261125000003_row_level_security` (RLS policies).

Database-level rules beyond foreign keys:
- **One head office per agency**: partial unique index on `Branch(agencyId) WHERE isHeadOffice AND deletedAt IS NULL` (Prisma `partialIndexes` preview).
- **One open invitation per email per agency**: partial unique index on `Invitation(agencyId, email) WHERE acceptedAt IS NULL AND revokedAt IS NULL`.
- **Branch manager** is a composite FK `(agencyId, managerMembershipId) → Membership(agencyId, id)`, and a membership manages at most one branch.
- Check constraints: logo ≤ 512 KB and PNG/JPEG/WebP only, lowercase invitation emails, non-negative extra seats.

Conventions:

- UUIDv7 primary keys: time-ordered, so they index well, and not enumerable.
- Every tenant-owned table has `agencyId` and `@@unique([agencyId, id])`.
- **Composite foreign keys** `(agencyId, xId) → (agencyId, id)`. For example, `Membership.branch` can only reference a branch of the same agency, so a cross-tenant link is rejected by PostgreSQL itself (covered by an integration test).
- Money is `Decimal(12,2)`. Soft delete uses `deletedAt`. Emails are stored lower-cased.
- CRM, immigration, finance, communication and automation models are added in their own phases, so each migration ships with code that uses it.

## 4. Authentication flow

1. **Register**: Zod validation, then rate limits (per IP and per email), an Argon2id hash (m=19 MiB, t=2, p=1), and `User` + `VerificationToken` (SHA-256 hash only, 24 h) + audit entry in one transaction. The verification email is sent afterwards. If the email already exists, the owner receives an "account exists" email and the response is identical, so accounts can't be enumerated.
2. **Verify**: the link opens a page with a **Verify** button (POST). Mail scanners that pre-fetch links can't consume the token. The token is consumed atomically (`updateMany … where consumedAt IS NULL`).
3. **Login**: the Server Action applies IP and email rate limits, then calls Auth.js `signIn("credentials")`. `authorize()` runs `authenticate()`, which:
   - burns equivalent CPU for unknown emails (timing equaliser)
   - locks the account for 15 minutes after 5 failures
   - reveals "unverified" or "suspended" only after the password is proven correct
   - on success, creates a `Session` row.
4. **Session**: Auth.js stores an encrypted JWT cookie (HttpOnly, SameSite=Lax, `__Secure-` prefix over HTTPS) containing only `sub` and `sid`. On every request `getCurrentUser()` re-validates the `Session` row (not revoked, not expired, user ACTIVE and verified). Revocation is therefore immediate even though the cookie is stateless. Lifetime is 7 days.
5. **Logout**: revokes the session row, writes an audit entry, then calls `signOut()`.
6. **Password reset**: generic response, 1 h single-use token. On reset, every session is revoked, the lockout is cleared, and a notification email is sent.

## 5. Tenant isolation

- The active tenant comes from the **URL slug plus a verified membership**: `requireTenant(slug)` looks up an `ACTIVE` membership of the *current session user* in a non-deleted agency. A client-supplied `agencyId` is never trusted.
- Non-members get **404**, not 403, so agency existence isn't disclosed. Suspended agencies redirect to the workspace list.
- `resolveTenant` is memoised per request with React `cache()`. The pure lookup lives in `src/server/services/tenant-resolver.ts` (no Auth.js dependency), so integration tests exercise the production code path.
- Server Actions take the slug only to pick *which* of the caller's memberships to use (`runTenantAction` → `tenantForAction`). Role, permissions, branch scope and `agencyId` always come from the server.
- Every tenant query filters by `ctx.agencyId`, composite FKs prevent cross-agency links, and **Row Level Security** enforces isolation inside PostgreSQL.

### Row Level Security (defence in depth)

Ten tables (`Agency`, `Branch`, `Membership`, `Invitation`, `AgencyRolePolicy`, `AgencyLogo`, `Subscription`, `SubscriptionEvent`, `UsageRecord`, `AuditLog`) have `ENABLE` and `FORCE ROW LEVEL SECURITY`. `FORCE` is needed because the app connects as the table owner, which otherwise bypasses RLS.

The model is **default deny**. A transaction must declare a mode through transaction-local settings, applied by `src/server/db/scoped.ts`:

| Helper | Settings | Sees |
|---|---|---|
| `withTenant(agencyId, fn)` | `app.rls_mode='tenant'`, `app.agency_id=<uuid>` | only that agency's rows (reads **and** writes, via `WITH CHECK`) |
| `withSystem(fn)` | `app.rls_mode='system'` | all rows. Only for vetted cross-tenant paths: login membership lookup, workspace list, onboarding, invitation acceptance, platform audit events |
| *(nothing)* | — | **no rows** |

A forgotten `where agencyId` therefore returns nothing instead of another agency's data. The settings are `set_config(..., true)`, so they never leak to the next transaction on a pooled connection (tested). Platform audit rows (`agencyId IS NULL`) are invisible to tenants.

Rules for developers:
- Never query tenant tables with the root `prisma` client. Use `withTenant` / `withSystem`.
- Inside a transaction, run queries **sequentially**. A transaction is one connection; `Promise.all` on it is unsafe.
- Data migrations touching these tables must start with `SELECT set_config('app.rls_mode','system',true)`.
- **Runtime privileges (verified 2026-11-26):** the app role has no `SUPERUSER`/`BYPASSRLS`/`CREATEROLE` and belongs to no privileged role, but it **owns** the tables. RLS therefore fully protects against application bugs, but not against arbitrary SQL execution as the app user (an owner can `ALTER TABLE … NO FORCE ROW LEVEL SECURITY`). Pre-production hardening: a non-owner `visaflow_app` role with DML-only grants (script in SETUP.md).
- **Guardrail:** `tests/integration/security-review.test.ts` fails if `withSystem`/`enterSystemMode` appears in any file outside a reviewed allowlist.
- **Concurrency (tested):** simultaneous invitations, branch creations and invitation acceptances cannot exceed plan limits or double-join; 40 interleaved tenant transactions on the pool never see each other's rows.

### Branch-level access

Members holding `branches:all` (Owner, Admin, Accountant by default) work across the agency. Everyone else is restricted to their own branch (`ctx.branchScope`). `branchScopeWhere(ctx)` filters lists, and `inBranchScope(ctx, id)` guards single records. Out-of-scope records look the same as missing ones (`NOT_FOUND`). Branch-restricted roles must be assigned a branch.

## 6. Authorization

`src/lib/permissions.ts` defines 40 grouped `resource:action` permissions (31 in Phase 2, plus `leads:convert`, `students:read_all` and `students:pii` in Phase 3, `catalogue:manage` and `documents:delete` in Phase 4, and `tasks:read_all`, `payments:refund`, `invoices:void` and `expenses:manage` in Phase 5) and default sets per role. Code checks **permissions, never roles** (`requirePermission(ctx, "team:manage")`).

- **Owner-only**: `billing:manage`, `roles:manage`. These can never be granted to another role.
- **Per-agency customisation**: owners can change any non-owner role's permissions (`AgencyRolePolicy`). The change applies on the member's next request.
- **Role hierarchy** (`src/lib/team-rules.ts`): `team:manage` says *whether* you may manage staff; rank says *whom*. Owner > Admin > Branch Manager > front-line roles. Owners may assign any role; others only roles below their own.
- **Invariants**: nobody changes their own access, and an agency always keeps at least one active owner.
- Navigation hides modules the member lacks permission for (UX only). Pages return 404 and actions return `FORBIDDEN` regardless.

## 6a. Staff invitations

- 256-bit token; only its SHA-256 hash is stored. Expires after 7 days and is **single use**: an atomic `updateMany … WHERE acceptedAt IS NULL AND revokedAt IS NULL AND expiresAt > now`.
- "Resend" issues a new token, so the old link stops working. Re-inviting the same email revokes the previous open invitation.
- Acceptance runs in system mode, authorised by the token. Existing accounts must be signed in with the invited email. New people create an account on the invite page, already verified because the single-use link proves they control the mailbox, and are signed in.
- Seats = active members + open, unexpired invitations, against `plan.maxStaff + subscription.extraSeats`. They're checked under a `SELECT … FOR UPDATE` lock on the subscription row, so concurrent invites can't oversell. The check happens on invite, accept and reactivate.
- Removing a member sets the status to `REMOVED` (row kept for history); the user account and their other agency memberships are untouched. Deactivation and removal take effect on the member's next request.

## 6b. Leads & students (Phase 3)

**Tables** (migrations `20261127000001_leads_students`, `20261127000002_leads_students_security`):

| Table | Purpose |
|---|---|
| `LeadSource` | Per-agency lead source list; 10 defaults are created at onboarding and back-filled for existing agencies |
| `Lead` | Enquiry. Phone stored as entered **plus E.164** (`phoneE164`), lower-cased email, branch (required), optional counsellor, status, priority, archive fields |
| `LeadStatusChange` / `LeadAssignment` | Structured, auditable history of every status move and (re)assignment, with actor and time |
| `FollowUp` | Call / meeting / email / WhatsApp, attached to **exactly one** lead or student (CHECK), with outcome and completion |
| `Student` | Created only by conversion. One per lead (`@@unique([agencyId, leadId])`), agency-unique `STU-000123` reference |
| `StudentPassport` | 1:1, separate table. Encrypted number + last 4 characters only |
| `Education` / `TestScore` | Academic history and IELTS/PTE/TOEFL/Duolingo/CELPIP results; score ranges are validated per test |
| `Note` | Internal notes on exactly one lead or student. Never edited or deleted; can be pinned |
| `ActivityLog` | User-facing timeline. **Append-only**: a database trigger rejects `UPDATE`/`DELETE`. Separate from the admin/security `AuditLog` |
| `ConsentRecord` | Type, source, granted/withdrawn timestamps and actors. Never deleted; copied to the student at conversion (`copiedFromId`) |

All 12 tables have default-deny RLS + `FORCE`. Every reference uses a same-agency composite FK. An integration test asserts that **every** table with an `agencyId` column has `FORCE` RLS and a policy, so a future table can't be added unprotected.

**Record-level access** (`leadScopeWhere` / `studentScopeWhere` in `src/lib/tenant-guards.ts`):
1. Branch: without `branches:all`, only the member's own branch.
2. Ownership: without `leads:read_all` / `students:read_all`, only records **assigned to the member**. Unassigned records therefore need `read_all` (approved rule).
3. User filters are combined with the scope using `AND`, so a query-string filter (`?branchId=`, `?assignee=`) can only narrow access, never widen it. This is covered by tests.

Records outside scope behave as "not found", and duplicate warnings for them reveal no details.

**Assignment.** New leads are unassigned (automatic assignment is Phase 7). The exception: a creator who can only see their *own* leads (e.g. a counsellor) keeps the lead, otherwise they couldn't see what they created. Assignment needs `leads:assign`. The assignee must be an active member who can read leads and works in the record's branch (or agency-wide). Moving a lead to another branch needs `branches:all`; pending follow-ups move with it.

**Pipeline.** Allowed moves live in `LEAD_TRANSITIONS` (`src/lib/leads/constants.ts`). `CONVERTED` is reachable only through conversion. `LOST` requires a reason (also a database CHECK). Status updates use optimistic concurrency (`updateMany … WHERE status = <expected>`).

**Duplicate detection** is a warning with an intentional override, never a block. Matching uses E.164 phone (primary or alternate) or normalised email, across leads and students. National numbers are interpreted using the record's chosen phone country (`libphonenumber-js`); numbers with a `+code` are parsed as such. Invalid numbers get no E.164 value and never match. Matches outside the member's scope are shown only as "a record exists outside your access".

**Conversion** (`conversion.service.ts`) is one transaction:
1. Lock the agency's subscription row and check the **active-client limit**. Only students with status `ACTIVE` count; the limit is also checked whenever a student becomes `ACTIVE` again.
2. `SELECT … FOR UPDATE` on the lead and re-check that it's convertible and not yet converted (the unique index is the final guard).
3. Create the student (lead preserved), copy GRANTED consents, set the lead to `CONVERTED`, and write the status-history, activity and audit rows.

Lock order is always subscription → lead, which avoids deadlocks. Tests: 5 concurrent conversions of one lead produce exactly 1 student; 8 concurrent conversions with 3 free slots produce exactly 3, with sequential reference numbers.

**Passport privacy:**
- AES-256-GCM application-level encryption (`src/lib/security/pii-crypto.ts`), with associated data `passport:<agencyId>:<studentId>`, so a ciphertext copied onto another record fails to decrypt.
- Stored as `v<keyVersion>:<iv>:<tag>:<data>`; a database CHECK rejects anything else (e.g. a plaintext number).
- Profiles show `••••` plus the last 4 only. The full number is returned only by an explicit reveal action that requires `students:pii` and writes `student.passport_revealed` to the audit log. The UI hides it again after 30 seconds.
- Passport values never appear in activity or audit payloads, and `redactSensitive` also strips `passport*` keys from logs.
- Key setup and rotation: SETUP.md and `scripts/rotate-pii-key.ts`.

## 6c. Applications, universities & documents (Phase 4)

**Tables** (migrations `20261206000001_applications_documents`, `20261206000002_applications_documents_security`):

| Table | Purpose |
|---|---|
| `University` / `Course` | Per-agency catalogue (`catalogue:manage`). A course belongs to one university; deactivated entries stay on existing applications |
| `Application` | One per university/course/visa attempt; many per student. Agency-unique `APP-000123`, visa type, destination, optional university/course/intake/external number, counsellor, status, optimistic `version`, soft delete (drafts only) |
| `ApplicationStageHistory` | Every status move with actor, time and reason. **Append-only** (trigger) |
| `DocumentChecklist` / `DocumentChecklistItem` | Agency-defined templates, one per destination + visa type. Templates start empty (no invented requirements) |
| `ApplicationChecklistItem` | The application's own copy, editable; links a document, or records a waiver (who, when, why) |
| `Document` | A student's document (optionally for an application): type, title, review status, expiry date, current version, soft delete |
| `DocumentVersion` | One uploaded file: opaque storage key, type, size, original name, uploader. Completed versions are **immutable** (trigger) |

Plus `applicationId` on `Note` and `ActivityLog`. All 9 new tables have default-deny RLS + `FORCE`.

**Integrity at the database level:**
- `(agencyId, universityId, courseId) → Course(agencyId, universityId, id)`: a course can only be stored with its own university, plus a CHECK that a course needs a university.
- Notes, timeline entries, documents and checklist items reference applications through `(agencyId, studentId, applicationId)`, so they can never point at another student's application. Checklist items reference documents the same way.
- CHECKs: rejection needs a reason; reviewed documents need a reviewer; waivers are all-or-nothing; file size 1 B–10 MB; MIME type allow-list; closed applications have `closedAt`.

**Access:** `applicationScopeWhere` / `documentScopeWhere` (`src/lib/tenant-guards.ts`). Both follow the **student**: branch scope always applies through the student; without `students:read_all` a member sees the work of students assigned to them plus any application assigned to them directly (and that application's documents). Passport scans additionally require `students:pii` — counsellors can upload them but not view them. Filters are ANDed with the scope.

**Workflow** (`APPLICATION_TRANSITIONS` in `src/lib/applications/constants.ts`): Draft ⇄ Documents pending → Ready to submit → Submitted → (Offer received, study visas only) → Visa filed → Approved / Refused → Closed; Withdrawn from any open stage. Refused and Withdrawn need a reason. **Ready to submit** and **Submitted** require every required checklist item to be verified or waived (`checklistReadiness`). Waiving or removing a required item needs `documents:verify`. Status changes use optimistic concurrency on `version`; two simultaneous moves produce exactly one winner.

**Storage** (`src/server/storage/`): a driver interface with an **S3 driver** (AWS SDK v3: S3, R2, MinIO) and a **local driver** for development (HMAC-signed, expiring URLs served by `/api/storage/local`; refused in production). Upload is three steps:
1. `requestDocumentUpload` checks permission, scope, declared type/extension/size and the **storage quota** (locks the subscription row; pending uploads reserve space for an hour), creates a `PENDING` version and returns a 5-minute presigned PUT.
2. The browser uploads directly to the bucket.
3. `completeDocumentUpload` (uploader only) checks the stored size and **sniffs the real file type from its first 8 KB**; a mismatch deletes the object and the pending rows. Otherwise the version gets the next number, becomes current, and the document returns to "awaiting verification".

Access goes through `getDocumentAccessUrl`: scope + passport check, then a **60-second** signed GET with `Content-Disposition` (Word files always download) — every access is audited (`document.accessed`). Keys look like `agencies/<id>/students/<id>/documents/<id>/<versionId>`, never containing names. File names are sanitised and never written to logs. Abandoned uploads: `npm run storage:purge-abandoned` (the only cross-tenant code path, `document-maintenance.service.ts`, allow-listed by the system-mode guardrail test).

## 6d. Tasks, finance & reports (Phase 5)

**Tables** (migrations `20261207000001_tasks_finance`, `20261207000002_tasks_finance_security`): `Task`, `FinanceSettings`, `BillableService`, `DocumentSequence`, `Invoice`, `InvoiceItem`, `InvoiceInstalment`, `Payment`, `Refund`, `Expense` — all FORCE RLS with same-agency composite FKs (`Invoice → Application` and `Task → Application` through `(agencyId, studentId, applicationId)`; `Refund → Payment` through `(agencyId, invoiceId, paymentId)`).

**Tasks** complement follow-ups (which stay the record of client calls/meetings). Visible to the assignee and the creator; `tasks:read_all` adds the member's branch scope. The follow-ups page ("Follow-ups & tasks") shows both by day and on the existing calendar; the counsellor filter is ANDed with scope.

**Money** is `Decimal(12,2)` in the database and integer paise in code (`src/lib/finance/money.ts`, BigInt for products). GST (`src/lib/finance/gst.ts`): each line keeps its configured rate; the APPLIED components are CGST+SGST (place of supply = agency state), IGST (other state) or none (agency not registered), each rounded half-up to the paisa. Rates must split evenly into two-decimal halves. VisaFlow calculates from the agency's settings; it doesn't decide tax treatment.

**Finance settings are explicit.** No invoice can be drafted until the agency saves its GST registration status, document heading and prefixes AND confirms its accountant reviewed them (`taxSetupConfirmedAt/By`, audited). "Registered" requires a GSTIN; a missing GSTIN never implies "not registered". Catalogue services carry SAC code + rate and override client-sent values.

**Invoice lifecycle.** DRAFT (editable, unnumbered) → ISSUED: one transaction recalculates with current settings, snapshots seller/buyer/tax mode/title, and allocates `PREFIX/YY-YY/NNNN` from `DocumentSequence` (INSERT … ON CONFLICT DO UPDATE … RETURNING: atomic and gap-free; rollback releases the number). Database triggers then make the invoice immutable (financial columns, lines, instalment schedule; no delete, no return to DRAFT); `DocumentSequence` can only move forward. VOID requires `invoices:void` and no money held (refund first); the number stays used.

**Payments & refunds** lock the invoice row, check the balance / refundable amount, append the record (append-only triggers), update `amountPaid`/`amountRefunded` and the status, and re-apply net payments to the instalment schedule oldest-first (`allocateToInstalments`, deterministic). CHECK constraints independently forbid overpayment and over-refund. Tested with concurrent payments, refunds and issues.

**Access.** Finance is branch-scoped (`payments:read` + branch scope), independent of counsellor assignment; counsellors have no finance permissions by default. Writes need the plan's `invoicesAndInstalments` feature (Growth/Pro); refunds aren't gated so collected money can always be returned. Reports need `reports:view` (finance figures also `payments:read`); breakdowns, GST summary, expenses & net and CSV export need `advancedReports` (Pro). CSV cells are neutralised against spreadsheet formulas.

**Database reconciliation** (migration `20261215000001_finance_integrity`): per-line CHECKs verify `taxable = round(qty × price, 2)`, each GST component `= round(taxable × rate / 100, 2)` and consistent applied rates. Deferred constraint triggers (checked at COMMIT) require every invoice's totals to equal the sum of its lines, its lines to apply GST as its `gstType` says, `amountPaid`/`amountRefunded` to equal the recorded payments/refunds, its status to match the money held, drafts to hold no payments, and instalments to add up to the total and be paid oldest-first with exactly the net amount received. Insert/update triggers keep an invoice in its student's branch and a linked task in its student's/lead's branch. These triggers run under the caller's RLS context, so they can't see — or validate against — another agency's rows. Tests: `tests/integration/finance-integrity.test.ts`.

**PDFs** (`src/server/finance/pdf.ts`, pdf-lib) are rendered on request from the stored snapshot and served `private, no-store` with a sandbox CSP by authenticated route handlers (404 for anyone without access). Standard fonts: "INR" instead of "₹"; unsupported characters print as "?".

## 6e. Notifications, WhatsApp & automation (Phase 6)

**Tables** (migrations `20261215000002_notifications`, `…03_notifications_security`, `…04_notifications_template_name_fix`): `NotificationDelivery` (the outbox), `NotificationAttempt` (append-only attempt log), `Notification` (in-app inbox), `NotificationPreference`, `AgencyNotificationSettings`, `WhatsAppConfiguration`, `WhatsAppTemplate`, `WhatsAppMessage` — all FORCE RLS with same-agency composite FKs; `Application.deadline` added. CHECK constraints: a recipient is exactly one member **or** one lead/student; in-app is members-only; attempts within bounds; final statuses carry `completedAt`; a PROCESSING row holds a lease; links are relative; ciphertext/phone/template formats.

```
Business event (service transaction) ─┐
Reminder scan (IST, per agency)  ─────┼─► notifyMembers / notifyClient ──► NotificationDelivery (QUEUED)
                                      │     • channels = agency switches ∧ member prefs / client consent
                                      │     • dedupeKey unique per (agency, channel) → no duplicates
Runner (cron route / npm run worker) ─┴─► claim (FOR UPDATE SKIP LOCKED, 5-min lease)
        ─► re-check (still relevant? switches, prefs, consent, contact, template) ─► provider
        ─► SENT / SKIPPED(reason) / QUEUED(backoff) / FAILED  + NotificationAttempt
WhatsApp webhook (HMAC-verified) ─► WhatsAppMessage + delivery status (never downgraded), STOP ⇒ consent withdrawn
```

- **Enqueue inside the business transaction** (`src/server/notifications/notify.ts`): the delivery row commits or rolls back with the change, so there are no lost or phantom notifications, and the request never waits on a provider. Dedupe keys are derived from the event (e.g. `app-status:<id>:<version>`, `task-due:<id>:<dueAt>`, `doc-expiry:<id>:<date>:<threshold>`), so retries, double clicks and repeated scans can't duplicate.
- **Worker** (`worker.ts`, system mode): claims due rows with a lease, re-validates at send time (a completed task, cancelled follow-up, submitted application, withdrawn consent or switched-off channel ⇒ SKIPPED with a reason), sends, then finalises guarded by `lockedBy`. Retryable provider errors back off `30 s × 2^(n-1)` ±20 % (cap 6 h, 5 attempts by default); permanent errors fail at once; expired leases are recovered. Structured logs carry ids and outcome codes only — no message bodies, addresses or credentials (addresses are stored masked in `sentTo`).
- **Providers**: in-app (`Notification` row), email (`sendEmailWithResult`, Resend with `idempotencyKey = notify-<deliveryId>`, agency-branded template, sender name/reply-to from settings), WhatsApp (`whatsapp-api.ts`: Graph API template messages only, error-code classification). WhatsApp sends require `WHATSAPP_SEND_ENABLED=true`.
- **Reminders** (`reminders.ts`): task due/overdue (ONCE or DAILY per member preference), follow-ups (clients only for meetings), document expiry and application deadlines at configured day thresholds, missing required checklist documents every N days. Dates are computed in Asia/Kolkata. They reuse the existing follow-ups/tasks — there is no separate reminder calendar. Rule-based automation is Phase 7.
- **WhatsApp configuration** (`whatsapp-config.ts`): token and app secret encrypted with `encryptPii` and AAD bound to the agency; verify token stored as SHA-256 and shown once; the per-agency webhook URL contains a random key. The webhook checks `X-Hub-Signature-256` with the agency's app secret, ignores other phone-number ids, stores inbound messages once, and treats opt-out keywords as a WhatsApp consent withdrawal (cancelling queued WhatsApp deliveries, audited).
- **Access**: own notifications/preferences only (by membership); settings, WhatsApp, delivery log, retries and consent lists need `agency:settings`; WhatsApp history on a lead/student needs `whatsapp:use` and record visibility. Config changes are audited without secret values.

## 6f. AI assistant & automation (Phase 7)

**Tables** (migrations `20261216000001_ai_automation`, `…02_ai_automation_security`): `AgencyAiSettings` (opt-in + accepted notice version), `AiRequest` (one row per provider call: reservation, tokens, latency, outcome — no content), `AiSuggestion` (the output awaiting review), `AutomationRule`, `AutomationExecution`. All FORCE RLS with same-agency composite FKs. Triggers: `AiRequest` settles once and can't be deleted; `AiSuggestion` output is immutable and reviewed once; `AutomationExecution` can't be deleted and SUCCEEDED/SKIPPED are final.

```
Staff action ─► gate (ai:use, plan, owner opt-in + current notice, feature switch, provider key, record scope, rate limit)
            ─► build redacted context in the tenant tx ─► advisory lock per agency ─► usage + reservation ≤ cap? ─► AiRequest(PENDING)
            ─► provider.generate() OUTSIDE any transaction (Claude, structured output)
            ─► settle AiRequest (actual tokens, status) + AiSuggestion(PENDING) ─► staff apply / dismiss (audited)
```

- **Provider boundary** (`src/server/ai/provider.ts`): services pass a system prompt, content blocks and a Zod schema; `anthropic-provider.ts` calls `client.beta.messages.parse` with `output_config.format = betaZodOutputFormat(schema)`, the server-side refusal fallback beta, and per-feature effort. Errors and refusals map to typed codes; logs carry feature, model and error class only.
- **Redaction** (`src/lib/ai/redact.ts`, `src/server/ai/context.ts`): structured fields are allow-listed (no phone/email/address/passport number); free text (notes, follow-up outcomes, staff instructions) passes through `redactText`. Records are wrapped as data, and prompts tell the model to treat them as data, never as instructions.
- **Cap**: usage = settled tokens since the IST month start + PENDING reservations younger than 10 min (a crashed request stops counting). The advisory lock makes concurrent reservations serial, so the cap can't be overrun.
- **No decisions**: prompts forbid eligibility judgments; scoring is follow-up urgency only and excludes personal characteristics. Applying anything is an explicit, permission-checked staff action in one transaction with the review mark.

**Automation** (`src/server/automation/`): `enqueueAutomation` runs inside the business transaction (lead created / status changed, conversion, application status, document rejected) and inserts one execution per matching active rule, unique on `(agency, rule, eventKey)`. The runner (`engine.ts`, system-mode claim with SKIP LOCKED leases, run before deliveries in each cycle) executes each run in its tenant transaction: actions and the final status commit together (exactly once); a throw rolls everything back and retries with backoff (1 min × 2^(n-1), cap 1 h), then FAILED (manually retryable). Actions act as the member who last saved the rule and are SKIPPED if that member is no longer active with `automation:manage`. Actions: assign an unassigned lead (least-loaded counsellor or a chosen member), create a task, notify, set lead priority. Rules never change statuses, contact clients or call the AI.

## 7. Security controls (Phase 1)

| Control | Implementation |
|---|---|
| Password storage | Argon2id, OWASP parameters |
| Sessions | Encrypted cookie + revocable DB session |
| CSRF | Server Actions check Origin against Host (built in); Auth.js routes use CSRF tokens; SameSite=Lax cookies |
| Rate limiting | Postgres fixed-window counters with hashed keys (`RateLimitBucket`), Redis-ready |
| Brute force | Per-account lockout |
| Enumeration | Generic responses and a timing equaliser |
| Open redirect | `safeRedirectPath()` |
| Input validation | Zod on client and server (same schema) |
| SQL injection | Prisma parameterisation; the single raw query uses tagged templates |
| XSS | React escaping; email templates escape all interpolations |
| Headers | `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, Referrer-Policy, Permissions-Policy, HSTS (prod) |
| Errors | Users see generic messages; structured logs with key redaction; `error.message` never rendered |
| Secrets | Server-only modules (`server-only`), validated env, `.env*` git-ignored |
| Audit | `AuditLog` for auth and agency events; written inside the business transaction where applicable |

Planned for later phases: nonce-based CSP (Phase 8), encrypted integration credentials (Phase 6), webhook signature verification (Phases 6 and 8).

## 8. Architecture decisions

- **ADR-001: Auth.js Credentials + JWT cookie + DB session row.** Auth.js's Credentials provider requires the JWT strategy. A `sid` in the JWT that is validated against `Session` restores server-side revocation.
- **ADR-002: Slug-based tenancy in the path** (`/{agencySlug}/…`) rather than subdomains. It's simpler for TLS, cookies and local development, and users can switch between agencies. Agency slugs can't shadow top-level routes because of a reserved list.
- **ADR-003: Postgres rate limiting** (no Redis). Works on serverless with no extra infrastructure; revisit only if load requires it.
- **ADR-004: `cacheComponents` disabled.** Next 16.4 enables Cache Components by default. Almost every CRM screen is per-user and per-tenant, so it would add Suspense and validation overhead for little benefit. Revisit for marketing pages.
- **ADR-005: Server Actions return `ActionResult`** and do not redirect, except form-only actions such as email verification. The client navigates, which keeps error handling explicit.
- **ADR-006: Nav items for unbuilt modules are shown disabled with "Soon"** instead of linking to placeholder pages. There are no fake buttons.
- **ADR-007: Default-deny RLS with explicit tenant/system transactions** rather than a Prisma extension that silently injects settings. It's explicit, testable and greppable, and the "system" call sites are few and reviewed.
- **ADR-008: Agency logos stored in PostgreSQL** (`AgencyLogo`, ≤ 512 KB, type checked by magic bytes, never SVG) and served by an authenticated route with `nosniff`, a sandbox CSP and private caching. Object storage arrives with documents in Phase 4.
- **ADR-009: Plan catalogue in code** (`src/lib/billing/catalogue.ts`), upserted by the seed, until the super-admin plan editor exists (Phase 8).
- **ADR-011: Direct-to-bucket uploads with post-upload verification.** Files go from the browser to private storage via presigned URLs (no 1 MB Server Action limit, no app-server bandwidth, works on Vercel). Because a presigned PUT can't enforce content, the server verifies size and magic bytes before a version becomes visible. E2E runs the real S3 driver against a local S3-compatible mock.
- **ADR-012: Finance integrity in the database, not just the app.** Immutable issued invoices, append-only payments/refunds, forward-only number series and payment bounds are enforced by triggers and CHECK constraints, so a bug or a manual query can't silently alter issued financial records.
- **ADR-013: PostgreSQL outbox instead of Redis + BullMQ for notifications.** The roadmap planned BullMQ; we chose a Postgres table processed with `FOR UPDATE SKIP LOCKED` leases. Jobs are enqueued atomically with the business change (no dual-write between Postgres and Redis), are protected by the same RLS and backups, need no extra service, and run on serverless via a cron route or on a VM via `npm run worker`. Trade-off: polling latency (seconds to minutes) and lower throughput than Redis — ample for agency-scale volumes; the provider/queue boundary (`runDeliveryBatch`) keeps a later move to a dedicated queue contained.
- **ADR-014: WhatsApp via the official Cloud API, templates only, off by default.** Each agency connects its own WABA; credentials are encrypted per agency; real sends need an explicit server switch (`WHATSAPP_SEND_ENABLED`); client messages need consent, and STOP replies are honoured automatically. Unofficial (web-automation) libraries are never used.
- **ADR-015: Claude behind a provider adapter; opt-in, redacted, capped, human-reviewed.** AI is off until the owner accepts a versioned data notice; contact details and ID numbers never leave the server; every call is reserved against a monthly cap under an advisory lock and logged without content; output is a suggestion staff must apply. The adapter keeps the provider swappable and lets tests inject a fake.
- **ADR-016: Automation runs in the existing outbox runner, not inline.** Executions are enqueued atomically with the event and processed by the same cron/worker as notifications, so a slow or broken rule can't fail a user's action, retries are safe (actions + status in one transaction), and no new infrastructure is needed.
- **ADR-010: Validation schemas must be idempotent.** Forms parse on the client and the action parses the *output* again, so "" → null transforms must also accept null. A unit test asserts `parse(parse(x))` for every form schema.
