# Development roadmap

Each phase ends with: migrations, typecheck, lint, unit + integration tests, and an updated status here.

> Product requirements reference: the ImmiFlow CRM brochure (`docs/ImmiFlow_CRM_Brochure.pdf`). It covers the client journey Enquiry → Counselling → Onboarding → Documents → Filed → Decision → After-care, country/visa checklists, client-facing alerts, SMS, instalments, and Punjabi/Hindi/English support. The product keeps the VisaFlow name.

## Phase 1: Foundation (approved 2026-11-25)

**Done**
- [x] Next.js 16 / TS strict / Tailwind 4 / shadcn (Radix) project
- [x] Prisma 7 schema: platform, identity, billing and security models with composite tenant FKs
- [x] Initial migration SQL (`prisma/migrations/20261118000000_init`)
- [x] Registration, email verification, login, logout, forgot/reset password
- [x] Argon2id, revocable DB sessions, rate limiting, lockout, audit log
- [x] Agency onboarding (agency, HO branch, OWNER, trial subscription)
- [x] Workspace picker, agency switcher, slug-based tenant resolution
- [x] RBAC permission matrix
- [x] Branded dashboard shell (light/dark, responsive)
- [x] Unit, integration and E2E test suites
- [x] Docs: README, SETUP, ARCHITECTURE, this roadmap

**Verified 2026-11-25 against local PostgreSQL 18.7**
- [x] Migration applied to `visaflow` and `visaflow_test`; no drift between the live DB and the schema
- [x] Seed applied (idempotent)
- [x] 65/65 Vitest (48 unit + 17 integration), 3/3 Playwright E2E (including cross-tenant 404)

**Product decision resolved (Phase 2):** plan catalogue aligned with the approved brochure.

**Deferred, by design**
- Global search, notifications and quick-create in the top bar: arrive with the modules they serve (Phases 3–6)
- Terms of Service and Privacy Policy pages: needed before public launch (legal content)

## Phase 2: Agency & team management (approved; committed 5650aab)

**Done**
- [x] Pricing aligned with the brochure: STARTER ₹1,499 / 2 users / 500 clients / 1 branch, GROWTH ₹3,499 / 6 users, PRO ₹6,999 / 15 users / multi-branch. Extra user ₹399, setup ₹4,999, yearly = 10× monthly, GST additional. Codes renamed in place (PROFESSIONAL→GROWTH, BUSINESS→PRO) with no data loss
- [x] PostgreSQL Row Level Security (default deny, FORCE, tenant/system modes) on 10 tables
- [x] Agency profile (business details, address, GSTIN) and logo upload
- [x] Branches: create, edit, head office, activate/deactivate, assign manager, plan limits
- [x] Staff: email invitations (single-use, 7-day, hashed tokens), accept with new or existing account, role and branch assignment, deactivate/reactivate, safe removal, seat limits
- [x] 31 granular permissions, per-agency role customisation (owner-only), role hierarchy, branch-level scoping
- [x] Team dashboard: totals, active, by branch, by role, seats
- [x] Agency switcher limited to active memberships; membership re-verified on every request
- [x] Audit logs for all administrative actions
- [x] Unit, RLS, integration, cross-agency, branch-scope, invitation, concurrency (seats, branches, acceptance, pool) and E2E tests

**Deferred**
- Separate non-owner DB role for the app (RLS currently relies on FORCE). The script is ready in SETUP.md; needs a superuser
- Upstream warning: Prisma 7.10's query interpreter sometimes issues parallel queries on a transaction connection (pg `DeprecationWarning`; harmless until pg 9). Our code runs transaction queries sequentially. Re-check on Prisma upgrades and keep `pg` < 9
- Dev-only console warning from `next-themes` 0.4.6 (inline theme script); replace with a small built-in provider
- Session/device management UI
- Audit log viewer UI (`audit:read` permission exists)
- Branch soft-delete UI (deactivate covers the need today)

## Phase 3: Leads and students (implemented and verified, awaiting approval)

Models: `Lead`, `LeadSource`, `LeadAssignment`, `Student`, `Education`, `TestScore`, `FollowUp`, `Note`, `ActivityLog`, `ConsentRecord` (plus `LeadStatusChange`, `StudentPassport`).

**Done**
- [x] Lead CRUD with archive, search, filters and pagination; record scope (branch + assigned-to-me unless `leads:read_all`) is ANDed with every filter
- [x] Duplicate detection on E.164-normalised phone and normalised email: a warning with an intentional "Save anyway"; matches outside the user's scope reveal no details
- [x] Status workflow with allowed transitions, LOST reason, optimistic concurrency, status history
- [x] Kanban pipeline (drag and drop plus a keyboard-accessible "Move to" menu)
- [x] Assignment with history; new leads stay unassigned
- [x] Follow-ups: schedule, complete with outcome, cancel; list and calendar views; next follow-up kept in sync
- [x] Notes (pinnable) and consent records (with audited withdrawal); exactly-one-parent CHECK constraints
- [x] Append-only `ActivityLog` timeline (DB trigger), separate from `AuditLog`
- [x] Lead sources: 10 defaults per agency, manageable in Settings; per-source counts on the dashboard
- [x] Atomic lead → student conversion (row locks, unique `(agencyId, leadId)`), consent copied, lead preserved
- [x] Active-client plan limit (ACTIVE students only), enforced on conversion and on every change to ACTIVE
- [x] Student profiles, education, test scores (per-test score ranges), student status and assignment
- [x] Passport numbers encrypted with AES-256-GCM (versioned keys, AAD bound to agency and student), masked by default, revealed only with `students:pii` and audited; key-rotation script with dry run and failure handling
- [x] FORCE RLS and policies on all 12 new tables; composite same-agency foreign keys; 34 permissions
- [x] Verification: 213/213 Vitest (unit + integration, including RLS coverage of every `agencyId` table), 2/2 key-rotation tests on a dedicated disposable database, 19/19 Playwright E2E against a production build

**Not built in Phase 3 (carried forward; to be scheduled)**
- CSV import/export of leads (the `leads:import_export` permission already exists)
- Top bar: global search and quick create
- ~~Source analytics beyond dashboard counts~~ — done in Phase 5 (Reports → Lead sources)

## Phase 4: Applications, universities and documents (approved; committed 9fca652)

Models: `Application`, `ApplicationStageHistory`, `University`, `Course`, `Document`, `DocumentVersion`, `DocumentChecklist` (plus `DocumentChecklistItem`, `ApplicationChecklistItem`).

**Done**
- [x] Per-agency university and course catalogue (`catalogue:manage`), activate/deactivate
- [x] Applications: several per student, APP numbers, study/visitor/work/PR/spouse/other, destination, university, course, intake, external number, counsellor
- [x] Workflow with allowed transitions (offer stage for study visas only), reasons for Refused/Withdrawn, optimistic concurrency, append-only status history, timeline and notes
- [x] Checklist templates per destination + visa type (start empty), copied into each application; add/remove items; waivers with reason; submission gate
- [x] Documents: private S3-compatible storage, direct uploads via 5-minute signed URLs, real file-type checks, 10 MB limit, storage quota per plan, versions (immutable), verify/reject with reason, PDF/image preview via 60-second signed URLs, audited access, expiry dates, soft delete
- [x] Passport scans restricted to `students:pii`
- [x] Documents hub: verification queue, rejected, expiring (30/60/90 days), missing required items; dashboard KPIs
- [x] RLS on all 9 new tables; same-agency and same-student composite FKs; 36 permissions

**Deferred, by decision**
- Expiry *reminders* to staff and clients: Phase 6 (notifications, jobs). Tracking and lists ship now
- Scheduled purge of abandoned uploads: Phase 6 (script today)
- Virus scanning of uploads: Phase 8 security audit

## Phase 5: Follow-ups, tasks, finance and reports (implemented, awaiting approval)

Models: `Task`, `Invoice`, `InvoiceItem`, `Payment`, `Expense`, `Refund` (plus `InvoiceInstalment`, `BillableService`, `FinanceSettings`, `DocumentSequence`).

**Done**
- [x] Tasks: priority, due date, assignment (branch-eligible members), status workflow, links to a lead/student/application, "Assigned to me / Created by me / Team" views
- [x] "My work": tasks shown with the Phase 3 follow-ups (overdue / today / upcoming) and on the same calendar, per-counsellor view for `tasks:read_all` — no duplicate calendar
- [x] Finance settings: explicit GST registration status, document heading, number prefixes, payment terms, bank/UPI, footer — confirmed as reviewed by the agency's accountant. A missing GSTIN is never interpreted as "no GST"
- [x] Billable services with SAC codes and GST rates (no universal rate)
- [x] Invoices: draft → issue (gap-free per-FY numbering, seller/buyer/tax snapshot) → immutable; void with reason (number never reused); CGST+SGST / IGST / no-GST
- [x] Instalment schedules (due date, amount, paid, outstanding, status) updated by payments and refunds
- [x] Payments (partial, methods, receipts) and refunds — append-only, row-locked, never over-paid or over-refunded
- [x] Expenses (branch-scoped, soft delete, audited)
- [x] Invoice and receipt PDFs (pdf-lib)
- [x] Reports: lead-source conversion, collections, outstanding & ageing (all plans); breakdowns, GST summary, expenses & net, CSV export (Pro)
- [x] Dashboard KPIs and Recharts charts; plan gating (Growth/Pro invoices & instalments, Pro advanced reports)
- [x] FORCE RLS on 10 new tables, triggers for immutability/append-only/forward-only numbering, 40 permissions

**Deferred, by decision**
- Task and invoice reminders (WhatsApp/email/notifications): Phase 6
- Expense receipt attachments: later
- Recurring tasks: not in the roadmap
- PDFs use standard fonts (no ₹ glyph or non-Latin scripts; "INR" is printed); a Unicode font can be embedded later

## Phase 6: Notifications, WhatsApp and automation (implemented, awaiting approval)

Models (as built): `NotificationDelivery` (job outbox), `NotificationAttempt`, `Notification`, `NotificationPreference`, `AgencyNotificationSettings`, `WhatsAppConfiguration` (encrypted credentials), `WhatsAppTemplate`, `WhatsAppMessage`; `Application.deadline`.

**Done**
- [x] Provider-independent pipeline: business events / reminder scan → notification service → PostgreSQL job queue → in-app, email (Resend) and WhatsApp (Cloud API) providers
- [x] Asynchronous delivery with retries (exponential backoff + jitter), failure tracking, idempotency (dedupe keys + Resend idempotency keys), delivery status, structured logs, tenant isolation; never blocks business transactions
- [x] In-app bell with unread count (30 s refresh + on focus), dropdown, notification centre with categories, filters, pagination, mark read / mark all read
- [x] Agency-branded email templates: welcome, task assigned/due/overdue, follow-up reminders, lead assigned, application status & deadlines, missing documents, document expiry/rejection, invoice issued, payment received; configurable sender name and reply-to
- [x] WhatsApp Cloud API: per-agency config (encrypted token & app secret, verify token shown once), approved-template mapping with ordered variables and language, signed webhooks (status updates, inbound replies), STOP opt-out → consent withdrawn, message history, mock provider for tests, Meta setup guide (SETUP.md)
- [x] Automated reminders in Asia/Kolkata with configurable thresholds; respect preferences, tenant and branch; suppressed for completed/cancelled/submitted/deleted records; re-armed when rescheduled
- [x] User preferences (per category: in-app, email, WhatsApp, reminder frequency) and agency channel controls (team + client channels)
- [x] Admin: notification settings, WhatsApp connection & webhook status, template mapping, delivery log, failed & retrying, retry/cancel, consent & opt-out records
- [x] FORCE RLS on 8 new tables, same-agency FKs, CHECK constraints, append-only attempt log, audited config changes; PII key rotation covers WhatsApp credentials

**Changed from the original plan, by decision**
- PostgreSQL outbox + cron route / `npm run worker` instead of Redis + BullMQ (no Redis infrastructure; ADR-013). Rate limiting stays in Postgres.
- Existing `ConsentRecord` (Phase 3) reused for WhatsApp/email opt-in; no separate `Conversation` model — messages are linked to the lead/student.

**Deferred**
- Free-form two-way WhatsApp inbox (24-hour service window), media messages: later
- Rule-based automation (`AutomationRule`): Phase 7
- Abandoned-upload purge as a scheduled job: still `npm run storage:purge-abandoned`
- Server-sent events/websockets for the bell (polling today)

## Phase 7: AI and automation (implemented, awaiting approval)

Models (as built): `AgencyAiSettings`, `AiRequest`, `AiSuggestion`, `AutomationRule`, `AutomationExecution`.

**Done**
- [x] Claude (Anthropic SDK) behind a provider adapter; structured outputs validated with Zod; server-side refusal fallback; typed error handling
- [x] Opt-in per agency (owner accepts a versioned data notice); per-feature switches; document reading owner-only
- [x] Redaction: allow-listed fields, phones/emails/IDs/links replaced with placeholders; document scans sent only for extraction
- [x] Growth + Pro with monthly token caps (1M / 3M, IST months), reservation under an advisory lock, per-member rate limit; Starter gets automation only
- [x] Lead and student summaries, message drafts (email/WhatsApp; English, Hindi, Punjabi), lead priority suggestions (follow-up urgency only), passport and English-test extraction (passport number never extracted)
- [x] Human review: suggestions applied, copied or dismissed by staff, audited; request log and usage meter in Settings → AI assistant
- [x] Automation rules: 5 triggers, conditions (status, branch, source, visa type, country), up to 5 actions (assign lead, create task, notify, set priority); idempotent enqueue in the business transaction; retries with backoff; run history with manual retry; acts as the rule's last editor
- [x] FORCE RLS on 5 new tables, CHECK constraints, append-only/settle-once triggers, `automation:manage` permission

**Changed from the original plan, by decision**
- Claude instead of OpenAI (provider adapter keeps it swappable)
- Natural-language queries not built (not selected for this phase)
- Conversation summaries and missing-document detection are covered by the student summary (it includes notes, follow-ups and missing required documents) rather than separate features

**Deferred**
- Natural-language queries/reports
- Automation actions that message clients or change statuses (deliberately excluded)
- Scheduled (time-based) automation triggers beyond the Phase 6 reminders

## Phase 8: Subscriptions, super admin and launch

Razorpay subscriptions (verified webhooks, idempotent via `SubscriptionEvent.providerEventId`), plan limits and usage metering, renewal and cancellation, super-admin console, nonce-based CSP, security audit, load testing, production deployment runbook.
