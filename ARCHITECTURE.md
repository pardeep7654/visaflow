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

`src/lib/permissions.ts` defines 31 grouped `resource:action` permissions and default sets per role. Code checks **permissions, never roles** (`requirePermission(ctx, "team:manage")`).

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
- **ADR-007: Default-deny RLS with explicit tenant/system transactions** rather than a Prisma extension that silently injects settings. It's explicit, testable and greppable, and the "system" call sites are few and reviewed.
- **ADR-008: Agency logos stored in PostgreSQL** (`AgencyLogo`, ≤ 512 KB, type checked by magic bytes, never SVG) and served by an authenticated route with `nosniff`, a sandbox CSP and private caching. Object storage arrives with documents in Phase 4.
- **ADR-009: Plan catalogue in code** (`src/lib/billing/catalogue.ts`), upserted by the seed, until the super-admin plan editor exists (Phase 8).
- **ADR-010: Validation schemas must be idempotent.** Forms parse on the client and the action parses the *output* again, so "" → null transforms must also accept null. A unit test asserts `parse(parse(x))` for every form schema.
