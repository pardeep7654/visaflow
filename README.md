# VisaFlow CRM

Multi-tenant SaaS CRM for immigration consultants and study-abroad agencies, starting with Punjab, Haryana and Chandigarh.

> **Status: Phase 2 (agency & team management).** Authentication, onboarding, team, branches, permissions and agency settings are implemented. CRM modules (leads, students, applications, and so on) arrive in later phases; see [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## What works today

| Area | Implemented |
|---|---|
| Accounts | Register, email verification (single-use, hashed tokens), login, logout, forgot/reset password |
| Security | Argon2id hashing, revocable server-side sessions, Postgres-backed rate limiting, account lockout, audit log, open-redirect protection, security headers |
| Tenancy | Agency onboarding, multiple agencies per user, workspace switcher, slug + verified-membership tenant resolution, **PostgreSQL Row Level Security** (default deny) |
| Team | Email invitations (single-use, expiring), accept with new or existing account, role & branch assignment, deactivate/reactivate, safe removal, seat limits, team dashboard |
| Branches | Create/edit, head office, activate/deactivate, branch managers, plan branch limits, branch-level access scoping |
| Settings | Agency profile & business details, logo upload, per-agency role permission management |
| RBAC | 31 granular permissions, role hierarchy, owner-only billing/role management |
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
| `npm run check` | typecheck + lint + test |
| `npm run db:migrate` | Create/apply a migration in development |
| `npm run db:deploy` | Apply migrations (CI/production) |
| `npm run db:seed` | Seed reference data |
| `npm run db:studio` | Prisma Studio |
