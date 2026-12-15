import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { runNotificationCycle } from "@/server/notifications/cycle";

/**
 * Scheduler endpoint for serverless hosting (e.g. Vercel Cron every 5 min):
 * `Authorization: Bearer <CRON_SECRET>`. Disabled when CRON_SECRET is unset.
 * Self-hosted deployments can run `npm run worker` instead.
 */
export const maxDuration = 60;

function authorised(req: Request): boolean {
  const secret = env().CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function handle(req: Request) {
  if (!authorised(req)) return new Response("Not found", { status: 404 });
  const result = await runNotificationCycle({ budgetMs: 45_000 });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
