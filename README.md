# VisaFlow CRM

Multi-tenant SaaS CRM for immigration consultants and study-abroad agencies, starting with Punjab, Haryana and Chandigarh.

> **Status: Phase 1 (foundation).** Authentication, agency onboarding and the dashboard shell are implemented. CRM modules (leads, students, applications, and so on) arrive in later phases; see [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md).

## What works today

| Area | Implemented |
|---|---|
| Accounts | Register, email verification (single-use, hashed tokens), login, logout, forgot/reset password |
| Security | Argon2id hashing, revocable server-side sessions, Postgres-backed rate limiting, account lockout, audit log, open-redirect protection, security headers |
| Tenancy | Agency onboarding (agency, Head Office branch, OWNER membership, 14-day trial in one transaction), multiple agencies per user, workspace switcher, slug-based tenant resolution with membership checks |
| RBAC | Permission matrix for 6 roles (enforced in UI now, and across all modules from Phase 2) |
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
