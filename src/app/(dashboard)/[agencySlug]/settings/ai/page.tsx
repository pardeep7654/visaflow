import type { Metadata } from "next";
import { FormAlert } from "@/components/shared/form-alert";
import { Pagination } from "@/components/shared/pagination";
import { AiSettingsForm } from "@/features/ai/components/ai-settings-form";
import { AI_FEATURE_LABELS } from "@/lib/ai/constants";
import { requirePagePermission, requireTenant } from "@/lib/tenant";
import { getAiSetup, listAiRequests } from "@/server/ai/service";

export const metadata: Metadata = { title: "AI assistant settings" };

const dt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const num = new Intl.NumberFormat("en-IN");
const STATUS: Record<string, string> = { PENDING: "Running", SUCCEEDED: "Done", FAILED: "Failed", REFUSED: "Declined" };

export default async function AiSettingsPage({ params, searchParams }: PageProps<"/[agencySlug]/settings/ai">) {
  const { agencySlug } = await params;
  const ctx = await requireTenant(agencySlug);
  requirePagePermission(ctx, "agency:settings");
  const sp = await searchParams;
  const page = Math.max(1, Math.min(1000, Number.parseInt(String(sp.page ?? "1"), 10) || 1));
  const setup = await getAiSetup(ctx);
  const log = await listAiRequests(ctx, page);
  const used = setup.usage.used + setup.usage.reserved;
  const cap = setup.plan.monthlyTokens;
  const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;

  return (
    <div className="grid gap-6">
      <div>
        <h2 className="font-semibold">AI assistant</h2>
        <p className="text-sm text-muted-foreground">Summaries, message drafts, priority suggestions and document reading, powered by Claude. Everything is a draft for your team to review.</p>
      </div>
      {!setup.provider.configured ? <FormAlert tone="info">AI isn&apos;t configured on this server yet (no provider key). Settings can be saved, but requests won&apos;t run.</FormAlert> : null}

      <AiSettingsForm
        agencySlug={ctx.agencySlug}
        initial={{ enabled: setup.settings.enabled, summariesEnabled: setup.settings.summariesEnabled, scoringEnabled: setup.settings.scoringEnabled, extractionEnabled: setup.settings.extractionEnabled }}
        noticeCurrent={setup.settings.noticeCurrent}
        acceptedAt={setup.settings.dataNoticeAcceptedAt ? dt.format(setup.settings.dataNoticeAcceptedAt) : null}
        canEnable={setup.canEnable}
        planIncluded={setup.plan.included}
      />

      <section className="grid gap-2 rounded-xl border bg-card p-5 shadow-xs" data-testid="ai-usage">
        <h2 className="font-semibold">This month&apos;s usage</h2>
        {setup.plan.included ? (
          <>
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="AI allowance used" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-sm text-muted-foreground">
              {num.format(used)} of {num.format(cap)} tokens used ({pct}%) on the {setup.plan.planName} plan. Resets on the 1st (India time).
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">The AI assistant is included in the Growth and Pro plans.</p>
        )}
      </section>

      <section className="grid gap-3">
        <h2 className="font-semibold">Request log</h2>
        <p className="text-sm text-muted-foreground">Who used the assistant, when and for what. What was sent is never stored here.</p>
        {log.rows.length ? (
          <>
            <ul className="divide-y rounded-xl border bg-card shadow-xs">
              {log.rows.map((r) => (
                <li key={r.id} data-testid="ai-request" className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                  <span className="font-medium">{AI_FEATURE_LABELS[r.feature]}</span>
                  <span className={r.status === "SUCCEEDED" ? "text-success" : r.status === "PENDING" ? "text-muted-foreground" : "text-destructive"}>{STATUS[r.status]}</span>
                  <span className="text-muted-foreground">{r.user.name}</span>
                  <span className="text-muted-foreground">{dt.format(r.createdAt)}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {num.format(r.inputTokens + r.outputTokens)} tokens{r.latencyMs != null ? ` · ${(r.latencyMs / 1000).toFixed(1)} s` : ""}
                    {r.errorCode ? ` · ${r.errorCode}` : ""}
                  </span>
                </li>
              ))}
            </ul>
            <Pagination basePath={`/${ctx.agencySlug}/settings/ai`} query={{}} page={log.page} pageCount={log.pageCount} total={log.total} pageSize={25} />
          </>
        ) : (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No AI requests yet.</p>
        )}
      </section>
    </div>
  );
}
