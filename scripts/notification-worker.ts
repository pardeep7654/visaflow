/**
 * Long-running notification worker for self-hosted deployments:
 *   npm run worker
 * Every 10 s it delivers queued messages; every 5 min it scans for due
 * reminders. Several workers may run at once (rows are claimed with
 * FOR UPDATE SKIP LOCKED). Stop with Ctrl+C (finishes the current batch).
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { runReminderScan } from "@/server/notifications/reminders";
import { runDeliveryBatch } from "@/server/notifications/worker";

const workerId = `worker-${process.pid}-${randomUUID().slice(0, 6)}`;
const DELIVERY_EVERY_MS = 10_000;
const SCAN_EVERY_MS = 5 * 60_000;
let stopping = false;
let lastScan = 0;

process.on("SIGINT", () => (stopping = true));
process.on("SIGTERM", () => (stopping = true));

async function loop() {
  console.log(`[${workerId}] notification worker started`);
  while (!stopping) {
    try {
      if (Date.now() - lastScan >= SCAN_EVERY_MS) {
        lastScan = Date.now();
        const scan = await runReminderScan();
        console.log(`[${workerId}] reminder scan`, JSON.stringify(scan));
      }
      let r;
      do {
        r = await runDeliveryBatch({ workerId, limit: 50 });
        if (r.claimed) console.log(`[${workerId}] delivered`, JSON.stringify(r));
      } while (r.claimed > 0 && !stopping);
    } catch (err) {
      console.error(`[${workerId}] cycle failed:`, err instanceof Error ? err.message : err);
    }
    await new Promise((res) => setTimeout(res, DELIVERY_EVERY_MS));
  }
  console.log(`[${workerId}] stopped`);
  process.exit(0);
}

void loop();
