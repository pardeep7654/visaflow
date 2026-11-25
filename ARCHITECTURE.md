# Architecture

## 1. Overview

VisaFlow is a single Next.js application (UI, Server Actions, Route Handlers) backed by PostgreSQL through Prisma. Background work (Phase 6+) runs in a separate BullMQ worker that shares the same service layer.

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
  components/{ui,layout,shared,brand}
  features/{auth,agencies}/{actions.ts,components/}
  generated/prisma/     Prisma client (generated, git-ignored)
  hooks/                use-server-form (RHF ↔ Server Action bridge)
  lib/                  auth, tenant, permissions, prisma, env, logger, security/, validations/
  server/{auth,actions,services,repositories}
  proxy.ts
tests/{unit,integration,e2e}
```

## 3. Data model (Phase 1)

| Group | Models |
|---|---|
| Identity | `User`, `Session`, `VerificationToken` |
| Tenancy | `Agency`, `Branch`, `Membership` |
| Billing | `Plan`, `Subscription`, `SubscriptionEvent`, `UsageRecord` |
| Security | `AuditLog`, `RateLimitBucket` |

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
- `requireTenant` is memoised per request with React `cache()`.
- Every tenant query filters by `ctx.agencyId`, and composite FKs back that up at the database level.
- **Phase 2 adds**:
  - a tenant-scoped Prisma client (`forTenant(ctx)`) that injects `agencyId` into every query
  - PostgreSQL **Row Level Security**: policies on `agencyId = current_setting('app.agency_id')::uuid`, set per transaction with `set_config(..., true)`, `FORCE ROW LEVEL SECURITY`, and a separate non-owner runtime role so policies apply to the app connection
  - cross-tenant isolation test suites.

## 6. Authorization

`src/lib/permissions.ts` maps roles to `resource:action` permissions. Code checks **permissions, never roles** (`requirePermission(ctx, "leads:assign")`). The matrix is unit-tested. Owner-only: `billing:manage`.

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

Planned for later phases: nonce-based CSP (Phase 8), encrypted integration credentials (Phase 6), signed-URL document access (Phase 4), webhook signature verification (Phases 6 and 8).

## 8. Architecture decisions

- **ADR-001: Auth.js Credentials + JWT cookie + DB session row.** Auth.js's Credentials provider requires the JWT strategy. A `sid` in the JWT that is validated against `Session` restores server-side revocation.
- **ADR-002: Slug-based tenancy in the path** (`/{agencySlug}/…`) rather than subdomains. It's simpler for TLS, cookies and local development, and users can switch between agencies. Agency slugs can't shadow top-level routes because of a reserved list.
- **ADR-003: Postgres rate limiting** until Redis arrives in Phase 6. Works on serverless with no extra infrastructure.
- **ADR-004: `cacheComponents` disabled.** Next 16.4 enables Cache Components by default. Almost every CRM screen is per-user and per-tenant, so it would add Suspense and validation overhead for little benefit. Revisit for marketing pages.
- **ADR-005: Server Actions return `ActionResult`** and do not redirect, except form-only actions such as email verification. The client navigates, which keeps error handling explicit.
- **ADR-006: Nav items for unbuilt modules are shown disabled with "Soon"** instead of linking to placeholder pages. There are no fake buttons.
