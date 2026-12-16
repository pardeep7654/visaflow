import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LinkTabs } from "@/components/shared/link-tabs";
import { Pagination } from "@/components/shared/pagination";
import { RuleForm, type RuleFormValue } from "@/features/automation/components/rule-form";
import { DeleteRuleButton, RetryRunButton, RuleToggle } from "@/features/automation/components/rule-controls";
import { AUTOMATION_ACTION_LABELS, AUTOMATION_EXECUTION_STATUS_LABELS, AUTOMATION_TRIGGER_LABELS, type AutomationActionType } from "@/lib/automation/constants";
import { AppError } from "@/lib/errors";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { getAutomationFormOptions, getAutomationRule, listAutomationExecutions, listAutomationRules } from "@/server/automation/service";
import type { AutomationExecutionStatus } from "@/generated/prisma/enums";

export const metadata: Metadata = { title: "Automation" };

const dt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const TONE: Partial<Record<AutomationExecutionStatus, string>> = { SUCCEEDED: "text-success", FAILED: "text-destructive", SKIPPED: "text-muted-foreground" };
const STATUSES = ["QUEUED", "PROCESSING", "SUCCEEDED", "SKIPPED", "FAILED"] as const;
const SKIP_REASONS: Record<string, string> = {
  rule_inactive: "Rule was turned off or deleted",
  conditions_changed: "Rule was edited and no longer matches",
  rule_owner_inactive: "The member who last saved the rule can no longer manage automation — save the rule again",
  record_unavailable: "The record was archived or deleted",
};

export default async function AutomationPage({ params, searchParams }: PageProps<"/[agencySlug]/settings/automation">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "automation:manage");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k][0] : sp[k]);
  const tab = one("tab") === "runs" ? "runs" : "rules";
  const base = `/${ctx.agencySlug}/settings/automation`;
  const ruleParam = one("rule");

  if (ruleParam) {
    const opts = await getAutomationFormOptions(ctx);
    let initial: RuleFormValue = {
      ruleId: null,
      name: "",
      trigger: "LEAD_CREATED",
      isActive: true,
      conditions: { statusTo: [], branchIds: [], sourceIds: [], visaTypes: [], countries: [] },
      actions: [{ type: "ASSIGN_LEAD", strategy: "LEAST_LOADED", membershipId: null }],
    };
    if (ruleParam !== "new") {
      if (!/^[0-9a-f-]{36}$/i.test(ruleParam)) notFound();
      const rule = await getAutomationRule(ctx, ruleParam).catch((e: unknown) => {
        if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
        throw e;
      });
      const c = rule.conditions as Partial<RuleFormValue["conditions"]>;
      initial = {
        ruleId: rule.id,
        name: rule.name,
        trigger: rule.trigger,
        isActive: rule.isActive,
        conditions: { statusTo: c.statusTo ?? [], branchIds: c.branchIds ?? [], sourceIds: c.sourceIds ?? [], visaTypes: c.visaTypes ?? [], countries: c.countries ?? [] },
        actions: rule.actions as RuleFormValue["actions"],
      };
    }
    return (
      <div className="grid gap-4">
        <div>
          <h2 className="font-semibold">{initial.ruleId ? "Edit rule" : "New automation rule"}</h2>
          <p className="text-sm text-muted-foreground">Rules run in the background within a minute or two of the event, on behalf of whoever saves the rule.</p>
        </div>
        <RuleForm agencySlug={ctx.agencySlug} initial={initial} branches={opts.branches} sources={opts.sources.filter((s) => s.isActive)} members={opts.members} />
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Automation</h2>
          <p className="text-sm text-muted-foreground">Assign leads, create tasks and alert your team automatically. Rules never change statuses, send messages to clients or make eligibility decisions.</p>
        </div>
        <Button asChild size="sm">
          <Link href={`${base}?rule=new`}>New rule</Link>
        </Button>
      </div>
      <LinkTabs
        active={tab}
        tabs={[
          { key: "rules", label: "Rules", href: base },
          { key: "runs", label: "Run history", href: `${base}?tab=runs` },
        ]}
      />
      {tab === "rules"
        ? await (async () => {
            const rules = await listAutomationRules(ctx);
            if (!rules.length) return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No rules yet. Create one to assign new leads or set up follow-up tasks automatically.</p>;
            return (
              <ul className="divide-y rounded-xl border bg-card shadow-xs">
                {rules.map((r) => (
                  <li key={r.id} data-testid="automation-rule" className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <RuleToggle agencySlug={ctx.agencySlug} ruleId={r.id} name={r.name} isActive={r.isActive} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{r.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {AUTOMATION_TRIGGER_LABELS[r.trigger]} → {(r.actions as { type: AutomationActionType }[]).map((a) => AUTOMATION_ACTION_LABELS[a.type]).join(", ")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Runs: {r.runs.SUCCEEDED ?? 0} done · {r.runs.SKIPPED ?? 0} skipped · {r.runs.FAILED ?? 0} failed · saved by {r.updatedBy.name}
                      </p>
                    </div>
                    <Button asChild size="sm" variant="outline">
                      <Link href={`${base}?rule=${r.id}`}>Edit</Link>
                    </Button>
                    <DeleteRuleButton agencySlug={ctx.agencySlug} ruleId={r.id} name={r.name} />
                  </li>
                ))}
              </ul>
            );
          })()
        : await (async () => {
            const statusParam = one("status");
            const status = (STATUSES as readonly string[]).includes(statusParam ?? "") ? (statusParam as AutomationExecutionStatus) : null;
            const page = Math.max(1, Math.min(1000, Number.parseInt(one("page") ?? "1", 10) || 1));
            const { rows, total, pageCount } = await listAutomationExecutions(ctx, { page, status });
            return (
              <div className="grid gap-3">
                <div className="flex flex-wrap gap-2 text-sm">
                  {[null, ...STATUSES].map((s) => (
                    <Link key={s ?? "all"} href={s ? `${base}?tab=runs&status=${s}` : `${base}?tab=runs`} className={cn("rounded-full border px-3 py-1", s === status ? "border-primary bg-primary/10" : "text-muted-foreground")}>
                      {s ? AUTOMATION_EXECUTION_STATUS_LABELS[s] : "All"}
                    </Link>
                  ))}
                </div>
                {rows.length ? (
                  <ul className="divide-y rounded-xl border bg-card shadow-xs">
                    {rows.map((e) => {
                      const result = e.result as { actions?: { type: AutomationActionType; outcome: string; detail?: string }[]; reason?: string } | null;
                      const record = e.student ? { name: e.student.fullName, href: `/${ctx.agencySlug}/students/${e.studentId}` } : e.lead ? { name: e.lead.fullName, href: `/${ctx.agencySlug}/leads/${e.leadId}` } : null;
                      return (
                        <li key={e.id} data-testid="automation-run" className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                          <span className="font-medium">{e.rule.name}</span>
                          {e.rule.deletedAt ? <Badge variant="outline">deleted</Badge> : null}
                          <span className={TONE[e.status]}>{AUTOMATION_EXECUTION_STATUS_LABELS[e.status]}</span>
                          {record ? (
                            <Link href={record.href} className="hover:underline">
                              {record.name}
                            </Link>
                          ) : null}
                          <span className="text-muted-foreground">{dt.format(e.createdAt)}</span>
                          <span className="w-full text-xs text-muted-foreground">
                            {result?.reason ? (SKIP_REASONS[result.reason] ?? result.reason) : null}
                            {result?.actions?.map((a) => `${AUTOMATION_ACTION_LABELS[a.type]}: ${a.outcome === "done" ? "done" : `skipped (${a.detail})`}`).join(" · ")}
                            {e.status === "FAILED" || e.status === "QUEUED" ? (e.lastErrorCode ? `Attempt ${e.attempts}/${e.maxAttempts} failed: ${e.lastErrorCode}` : null) : null}
                          </span>
                          {e.status === "FAILED" ? <RetryRunButton agencySlug={ctx.agencySlug} executionId={e.id} /> : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No runs yet.</p>
                )}
                <Pagination basePath={base} query={{ tab: "runs", status: status ?? undefined }} page={page} pageCount={pageCount} total={total} pageSize={25} />
              </div>
            );
          })()}
    </div>
  );
}
