# Development roadmap

Each phase ends with: migrations, typecheck, lint, unit + integration tests, and an updated status here.

> Product requirements reference: the ImmiFlow CRM brochure (`docs/ImmiFlow_CRM_Brochure.pdf`). It covers the client journey Enquiry → Counselling → Onboarding → Documents → Filed → Decision → After-care, country/visa checklists, client-facing alerts, SMS, instalments, and Punjabi/Hindi/English support. The product keeps the VisaFlow name.

## Phase 1: Foundation (complete, awaiting approval)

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

**Open product decision**
- Plan catalogue: the seed uses placeholder plans; the product brochure specifies Starter ₹1,499 / Growth ₹3,499 / Pro ₹6,999 with different user limits.

**Deferred, by design**
- Global search, notifications and quick-create in the top bar: arrive with the modules they serve (Phases 3–6)
- Terms of Service and Privacy Policy pages: needed before public launch (legal content)

## Phase 2: Multi-tenancy hardening and team

- Tenant-scoped Prisma client `forTenant(ctx)` (auto `agencyId` scoping)
- PostgreSQL RLS policies, `FORCE RLS`, separate runtime DB role, per-transaction `app.agency_id`
- Team: invitations (`TokenPurpose.INVITATION`), roles, suspend/remove, seat limits from plan
- Branches CRUD with plan limits
- Agency settings (profile, GSTIN, address)
- Session management UI (list and revoke devices)
- Cross-tenant isolation test suite (every repository method)

## Phase 3: Leads and students

Models: `Lead`, `LeadSource`, `LeadAssignment`, `Student`, `Education`, `TestScore`, `FollowUp`, `Note`, `ActivityLog`, `ConsentRecord`.
Lead CRUD, filters, pagination, CSV import/export, duplicate detection (phone/email), assignment, Kanban pipeline, follow-up history, source analytics, student profiles, lead→student conversion.
Top bar: global search, quick create.

## Phase 4: Applications, universities and documents

Models: `Application`, `ApplicationStageHistory`, `University`, `Course`, `Document`, `DocumentVersion`, `DocumentChecklist`.
Workflow state machine with allowed transitions, timeline, checklists, private S3 storage with short-lived signed URLs, previews, verification, versioning, expiry tracking.

## Phase 5: Follow-ups, tasks, finance and reports

Models: `Task`, `Invoice`, `InvoiceItem`, `Payment`, `Expense`, `Refund`.
Calendar, daily follow-ups, overdue, task assignment, invoices with GST, partial payments, refunds, receipt PDFs, financial reports (all in Decimal, transactional). Real dashboard KPIs and Recharts.

## Phase 6: Communication and jobs

Models: `Integration` (encrypted credentials), `Conversation`, `Message`, `MessageTemplate`, `Notification`, `ScheduledJob`.
WhatsApp Cloud API (verified webhooks, templates, delivery status, opt-out), Resend email, in-app notifications, Redis + BullMQ worker, Redis rate limiter.

## Phase 7: AI and automation

Models: `AutomationRule`, `AutomationExecution`.
OpenAI: lead summaries, scoring assistance, conversation summaries, document extraction, missing-document detection, message suggestions, NL queries. Everything is human-reviewed and never makes eligibility decisions. Rule engine with idempotent, retryable jobs.

## Phase 8: Subscriptions, super admin and launch

Razorpay subscriptions (verified webhooks, idempotent via `SubscriptionEvent.providerEventId`), plan limits and usage metering, renewal and cancellation, super-admin console, nonce-based CSP, security audit, load testing, production deployment runbook.
