import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

export type Tx = Prisma.TransactionClient;

type TxOptions = { timeout?: number; maxWait?: number };

const DEFAULT_TX: TxOptions = { timeout: 15_000, maxWait: 5_000 };

/**
 * Row Level Security access modes (see migration 20261125000003_row_level_security).
 *
 * Tables holding tenant data are DEFAULT DENY: a query sees rows only inside a
 * transaction that declared a mode. These helpers are the ONLY way application
 * code should read or write tenant tables.
 */

/** Puts an existing transaction into tenant mode for one agency. */
export async function enterTenantMode(tx: Tx, agencyId: string): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.rls_mode', 'tenant', true), set_config('app.agency_id', ${agencyId}, true)`;
}

/**
 * Puts an existing transaction into system mode (cross-tenant). Only for vetted
 * code paths that cannot know the tenant in advance: membership lookup at login,
 * agency onboarding, invitation acceptance, platform audit events.
 */
export async function enterSystemMode(tx: Tx): Promise<void> {
  await tx.$queryRaw`SELECT set_config('app.rls_mode', 'system', true), set_config('app.agency_id', '', true)`;
}

/** Runs `fn` in a transaction that can only see/modify rows of `agencyId`. */
export function withTenant<T>(agencyId: string, fn: (tx: Tx) => Promise<T>, options: TxOptions = DEFAULT_TX): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await enterTenantMode(tx, agencyId);
    return fn(tx);
  }, options);
}

/** Runs `fn` in a cross-tenant system transaction. Keep call sites few and reviewed. */
export function withSystem<T>(fn: (tx: Tx) => Promise<T>, options: TxOptions = DEFAULT_TX): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await enterSystemMode(tx);
    return fn(tx);
  }, options);
}
