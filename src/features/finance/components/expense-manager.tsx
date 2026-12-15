"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useAction } from "@/hooks/use-action";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "@/lib/finance/constants";
import { formatInr, toPaise } from "@/lib/finance/money";
import { deleteExpenseAction, saveExpenseAction } from "@/features/finance/actions";
import type { ExpenseCategory } from "@/generated/prisma/enums";

export type ExpenseItem = {
  id: string;
  category: ExpenseCategory;
  description: string;
  amount: string;
  spentOn: string;
  vendor: string | null;
  reference: string | null;
  notes: string | null;
  branchId: string;
  branchName: string;
  recordedBy: string;
};

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function ExpenseDialog({ agencySlug, branches, expense, today, open, onOpenChange }: { agencySlug: string; branches: { id: string; name: string }[]; expense: ExpenseItem | null; today: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run, pending } = useAction();
  const [v, setV] = useState({
    branchId: expense?.branchId ?? branches[0]?.id ?? "",
    category: expense?.category ?? ("OTHER" as ExpenseCategory),
    description: expense?.description ?? "",
    amount: expense?.amount ?? "",
    spentOn: expense?.spentOn.slice(0, 10) ?? today,
    vendor: expense?.vendor ?? "",
    reference: expense?.reference ?? "",
    notes: expense?.notes ?? "",
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{expense ? "Edit expense" : "Record an expense"}</DialogTitle>
          <DialogDescription>Every change is kept in the audit log.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => saveExpenseAction(agencySlug, { expenseId: expense?.id ?? null, ...v, amount: v.amount as never }), expense ? "Expense updated" : "Expense recorded")) onOpenChange(false);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="exp-category">Category</Label>
              <Select value={v.category} onValueChange={(category) => setV({ ...v, category: category as ExpenseCategory })}>
                <SelectTrigger id="exp-category" className="h-9! w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {EXPENSE_CATEGORY_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {branches.length > 1 ? (
              <div className="grid gap-1.5">
                <Label htmlFor="exp-branch">Branch</Label>
                <Select value={v.branchId} onValueChange={(branchId) => setV({ ...v, branchId })}>
                  <SelectTrigger id="exp-branch" className="h-9! w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="exp-description">Description</Label>
              <Input id="exp-description" className="h-9" value={v.description} maxLength={200} onChange={(e) => setV({ ...v, description: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="exp-amount">Amount (INR)</Label>
              <Input id="exp-amount" className="h-9" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="exp-date">Date</Label>
              <Input id="exp-date" type="date" className="h-9" value={v.spentOn} onChange={(e) => setV({ ...v, spentOn: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="exp-vendor">Paid to (optional)</Label>
              <Input id="exp-vendor" className="h-9" value={v.vendor} maxLength={120} onChange={(e) => setV({ ...v, vendor: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="exp-ref">Reference (optional)</Label>
              <Input id="exp-ref" className="h-9" value={v.reference} maxLength={100} onChange={(e) => setV({ ...v, reference: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="exp-notes">Notes (optional)</Label>
            <Textarea id="exp-notes" rows={2} value={v.notes} maxLength={500} onChange={(e) => setV({ ...v, notes: e.target.value })} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || v.description.trim().length < 2 || !v.amount}>
              {expense ? "Save" : "Record expense"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ExpenseManager({ agencySlug, expenses, branches, totalAmount, today }: { agencySlug: string; expenses: ExpenseItem[]; branches: { id: string; name: string }[]; totalAmount: string; today: string }) {
  const { run, pending } = useAction();
  const [editing, setEditing] = useState<{ expense: ExpenseItem | null } | null>(null);
  const [deleting, setDeleting] = useState<ExpenseItem | null>(null);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Total of listed expenses: <span className="font-semibold text-foreground">{formatInr(toPaise(totalAmount))}</span>
        </p>
        <Button onClick={() => setEditing({ expense: null })}>
          <Plus /> Record expense
        </Button>
      </div>
      {expenses.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No expenses recorded.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card shadow-xs">
          {expenses.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="expense-row">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{x.description}</p>
                <p className="text-xs text-muted-foreground">
                  {EXPENSE_CATEGORY_LABELS[x.category]} · {dateFmt.format(new Date(x.spentOn))} · {x.branchName}
                  {x.vendor ? ` · ${x.vendor}` : ""} · by {x.recordedBy}
                </p>
              </div>
              <span className="font-semibold tabular-nums">{formatInr(toPaise(x.amount))}</span>
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${x.description}`} onClick={() => setEditing({ expense: x })}>
                <Pencil />
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label={`Delete ${x.description}`} onClick={() => setDeleting(x)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {editing ? <ExpenseDialog key={editing.expense?.id ?? "new"} agencySlug={agencySlug} branches={branches} expense={editing.expense} today={today} open onOpenChange={(o) => !o && setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this expense?"
        description="It's removed from lists and reports; the audit log keeps a record."
        confirmLabel="Delete expense"
        destructive
        pending={pending}
        onConfirm={async () => {
          if (deleting && (await run(() => deleteExpenseAction(agencySlug, deleting.id), "Expense deleted"))) setDeleting(null);
        }}
      />
    </div>
  );
}
