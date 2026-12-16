# VisaFlow CRM

Multi-tenant SaaS CRM for immigration consultants and study-abroad agencies, starting with Punjab, Haryana and Chandigarh.

> **Status: Phase 7 (AI assistant & automation).** Authentication, team & branches, permissions, leads, follow-ups and tasks, students, applications with checklists, private document storage, GST invoices with instalments, payments, refunds, expenses, reports, in-app/email/WhatsApp notifications, automated reminders, automation rules and an opt-in Claude AI assistant (summaries, message drafts, priority suggestions, document reading — all human-reviewed) are implemented. Subscriptions and launch are Phase 8; see [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## What works today

| Area | Implemented |
|---|---|
| Accounts | Register, email verification (single-use, hashed tokens), login, logout, forgot/reset password |
| Security | Argon2id hashing, revocable server-side sessions, Postgres-backed rate limiting, account lockout, audit log, open-redirect protection, security headers |
| Tenancy | Agency onboarding, multiple agencies per user, workspace switcher, slug + verified-membership tenant resolution, **PostgreSQL Row Level Security** (default deny) |
| Team | Email invitations (single-use, expiring), accept with new or existing account, role & branch assignment, deactivate/reactivate, safe removal, seat limits, team dashboard |
| Branches | Create/edit, head office, activate/deactivate, branch managers, plan branch limits, branch-level access scoping |
| Settings | Agency profile & business details, logo upload, per-agency role permission management |
| Leads | Create/edit/archive, search & filters, pagination, priorities, sources, E.164 duplicate warnings, Kanban pipeline (drag & drop + keyboard menu), assignment with history |
| Follow-ups | Call/meeting/email/WhatsApp, outcomes, overdue tracking, list + month calendar |
| Students | Atomic lead → student conversion, profiles, education, IELTS/PTE/TOEFL scores, encrypted passport (masked, audited reveal), active-client limits |
| Applications | Several per student, university & course catalogue, workflow from Draft to decision (allowed moves, reasons, status history), checklist templates per country + visa type, waivers, submission gate, list + board views |
| Documents | Private S3/R2 storage with direct signed uploads, real file-type checks, 10 MB limit, storage quota, versions, verify/reject, PDF & image preview via 60-second links, audited access, expiry tracking, passport scans restricted |
| Tasks | Assignable tasks linked to leads/students/applications, priorities, due dates, team view; shown with follow-ups by day and on one calendar |
| Finance | Explicit GST setup (accountant-confirmed), services with SAC codes & rates, GST invoices (CGST/SGST/IGST or none), instalments, partial payments, receipts, refunds, void & reissue, expenses, invoice/receipt PDFs |
| Reports | Lead-source conversion, collections, outstanding & ageing; Pro: breakdowns, GST summary, expenses & net, CSV export; dashboard charts |
| Notifications | In-app bell (unread count, live refresh) and notification centre, per-member channel preferences, agency-branded emails, agency channel controls, delivery log with retries; PostgreSQL job queue with backoff and idempotency |
| WhatsApp | Official Cloud API per agency (encrypted credentials), approved-template mapping, signed status/reply webhooks, consent-gated client messages, STOP opt-out, message history on leads/students; real sends only when explicitly enabled |
| Reminders | Task due/overdue, follow-ups, document expiry, application deadlines, missing documents and status updates — Asia/Kolkata, configurable, never duplicated, suppressed once no longer relevant |
| History | Notes, append-only activity timeline, status & assignment history, consent records with withdrawal |
| RBAC | 40 granular permissions, record-level scope (branch + assigned), role hierarchy, owner-only billing/role management |
| Pricing | Starter ₹1,499 · Growth ₹3,499 · Pro ₹6,999 per month (GST extra), extra users ₹399 — no payment gateway yet |
| UI | Branded light/dark shell, responsive sidebar, agency switcher, user menu, dashboard showing only real data |

## Stack

Next.js 16.4 (App Router, Server Actions) · React 19 · TypeScript (strict) · Tailwind CSS 4 · shadcn/ui (Radix) · Prisma 7 + PostgreSQL · Auth.js v5 · Zod 4 · React Hook Form · Vitest · Playwright

## Quick start

```bash
npm install
cp .env.example .env          # then fill DATABASE_URL and AUTH_SECRET
npm run db:deploy             # apply migrations
npm run db:seed               # plan catalogue (+ demo agency if SEED_DEMO=true)
npm run dev
```

Full instructions: [SETUP.md](SETUP.md). Design and security model: [ARCHITECTURE.md](ARCHITECTURE.md).

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `start` | Production build / serve |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | Vitest (unit + integration; integration is skipped if `TEST_DATABASE_URL` is unreachable) |
| `npm run test:e2e` | Playwright end-to-end tests (need a test database) |
| `npm run worker` | Long-running notification & reminder processor (alternative to the cron route) |
| `npm run storage:purge-abandoned` | Removes document uploads that were started but never completed (run daily) |
| `npm run check` | typecheck + lint + test |
| `npm run db:migrate` | Create/apply a migration in development |
| `npm run db:deploy` | Apply migrations (CI/production) |
| `npm run db:seed` | Seed reference data |
| `npm run db:studio` | Prisma Studio |
