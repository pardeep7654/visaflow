import "server-only";
import { runReminderScan } from "./reminders";
import { runDeliveryBatch, type WorkerDeps } from "./worker";

/**
 * One scheduler tick: scan for due reminders, then deliver queued messages
 * until the queue is empty or the time budget is used. Safe to run from
 * several places at once (scan is idempotent; claims use SKIP LOCKED).
 */
export async function runNotificationCycle(opts: { scan?: boolean; budgetMs?: number; batchSize?: number; workerId?: string; deps?: WorkerDeps } = {}) {
  const started = Date.now();
  const scan = opts.scan === false ? null : await runReminderScan((opts.deps?.now ?? (() => new Date()))());
  const delivery = { claimed: 0, success: 0, skip: 0, error: 0, retry: 0 };
  while (Date.now() - started < (opts.budgetMs ?? 25_000)) {
    const r = await runDeliveryBatch({ limit: opts.batchSize ?? 50, workerId: opts.workerId, deps: opts.deps });
    for (const k of Object.keys(delivery) as (keyof typeof delivery)[]) delivery[k] += r[k];
    if (r.claimed === 0) break;
  }
  return { scan, delivery, durationMs: Date.now() - started };
}
