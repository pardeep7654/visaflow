import "server-only";
import { fromPaise, toPaise } from "@/lib/finance/money";
import { AppError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import type { RequestMeta } from "@/lib/security/request-meta";
import { branchScopeWhere, inBranchScope, requirePermission } from "@/lib/tenant-guards";
import type { ExpenseFilters, expenseSchema } from "@/lib/validations/finance";
import { withTenant } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import { assertPlanFeature } from "@/server/services/plan-limits.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { Prisma } from "@/generated/prisma/client";
import type { z } from "zod";

/*
 * Agency expenses (`expenses:manage`), branch-scoped. Part of the finance
 * module, so writes need the plan's invoices & instalments feature.
 * Soft-deleted; every change is audited.
 */

type ExpenseWrite = z.output<typeof expenseSchema>;

export function expenseScopeWhere(ctx: TenantContext): Prisma.ExpenseWhereInput {
  requirePermission(ctx, "expenses:manage");
  return { agencyId: ctx.agencyId, deletedAt: null, ...(branchScopeWhere(ctx) as Prisma.ExpenseWhereInput) };
}

export async function saveExpense(ctx: TenantContext, input: ExpenseWrite, meta: RequestMeta) {
  requirePermission(ctx, "expenses:manage");
  return withTenant(ctx.agencyId, async (tx) => {
    await assertPlanFeature(tx, ctx.agencyId, "invoicesAndInstalments");
    const branch = await tx.branch.findFirst({ where: { id: input.branchId, agencyId: ctx.agencyId, deletedAt: null } });
    if (!branch || !inBranchScope(ctx, branch.id)) throw new AppError("Branch not found.", "NOT_FOUND");
    const { expenseId, ...rest } = input;
    const data = { ...rest, amount: fromPaise(toPaise(rest.amount)), spentOn: new Date(`${rest.spentOn}T00:00:00Z`) };
    if (expenseId) {
      const existing = await tx.expense.findFirst({ where: { AND: [expenseScopeWhere(ctx), { id: expenseId }] } });
      if (!existing) throw new AppError("Expense not found.", "NOT_FOUND");
      await tx.expense.update({ where: { id: existing.id }, data });
      await recordAudit({ action: "expense.updated", entityType: "Expense", entityId: existing.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { amount: data.amount, previousAmount: existing.amount.toString(), category: data.category }, ...meta }, tx);
      return { expenseId: existing.id };
    }
    const created = await tx.expense.create({ data: { agencyId: ctx.agencyId, ...data, recordedByUserId: ctx.userId }, select: { id: true } });
    await recordAudit({ action: "expense.recorded", entityType: "Expense", entityId: created.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { amount: data.amount, category: data.category }, ...meta }, tx);
    return { expenseId: created.id };
  });
}

export async function deleteExpense(ctx: TenantContext, expenseId: string, meta: RequestMeta) {
  requirePermission(ctx, "expenses:manage");
  await withTenant(ctx.agencyId, async (tx) => {
    const existing = await tx.expense.findFirst({ where: { AND: [expenseScopeWhere(ctx), { id: expenseId }] } });
    if (!existing) throw new AppError("Expense not found.", "NOT_FOUND");
    await tx.expense.update({ where: { id: existing.id }, data: { deletedAt: new Date(), deletedByUserId: ctx.userId } });
    await recordAudit({ action: "expense.deleted", entityType: "Expense", entityId: existing.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { amount: existing.amount.toString(), category: existing.category }, ...meta }, tx);
  });
}

export async function listExpenses(ctx: TenantContext, f: ExpenseFilters) {
  const page = f.page ?? 1;
  const where: Prisma.ExpenseWhereInput = { AND: [expenseScopeWhere(ctx), f.branchId ? { branchId: f.branchId } : {}, f.category ? { category: f.category } : {}] };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.expense.count({ where });
    const sum = await tx.expense.aggregate({ where, _sum: { amount: true } });
    const rows = await tx.expense.findMany({
      where,
      orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: { id: true, category: true, description: true, amount: true, spentOn: true, vendor: true, reference: true, notes: true, branchId: true, branch: { select: { name: true } }, recordedBy: { select: { name: true } } },
    });
    return { rows, total, totalAmount: sum._sum.amount?.toString() ?? "0", page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}
