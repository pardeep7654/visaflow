"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { deleteAutomationRuleAction, retryAutomationExecutionAction, setAutomationRuleActiveAction } from "@/features/automation/actions";
import { useAction } from "@/hooks/use-action";

export function RuleToggle({ agencySlug, ruleId, name, isActive }: { agencySlug: string; ruleId: string; name: string; isActive: boolean }) {
  const { run, pending } = useAction();
  return (
    <Switch
      aria-label={`${name} is on`}
      checked={isActive}
      disabled={pending}
      onCheckedChange={(x) => void run(() => setAutomationRuleActiveAction(agencySlug, ruleId, x), x ? "Rule turned on" : "Rule turned off")}
    />
  );
}

export function DeleteRuleButton({ agencySlug, ruleId, name }: { agencySlug: string; ruleId: string; name: string }) {
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setOpen(true)}>
        Delete
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete “${name}”?`}
        description="The rule stops running. Queued runs are skipped; the run history is kept."
        confirmLabel="Delete rule"
        destructive
        pending={pending}
        onConfirm={() => void run(() => deleteAutomationRuleAction(agencySlug, ruleId), "Rule deleted", () => setOpen(false))}
      />
    </>
  );
}

export function RetryRunButton({ agencySlug, executionId }: { agencySlug: string; executionId: string }) {
  const { run, pending } = useAction();
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={() => void run(() => retryAutomationExecutionAction(agencySlug, executionId), "Queued to run again")}>
      Retry
    </Button>
  );
}
