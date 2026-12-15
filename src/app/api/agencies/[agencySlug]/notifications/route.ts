import { resolveTenant } from "@/lib/tenant";
import { getUnreadCount, listMyNotifications } from "@/server/notifications/service";

/**
 * The bell's data for the signed-in member: unread count + latest items.
 * Polled by the client (no page revalidation); own notifications only.
 */
export async function GET(_req: Request, { params }: RouteContext<"/api/agencies/[agencySlug]/notifications">) {
  const { agencySlug } = await params;
  const tenant = await resolveTenant(agencySlug);
  if (tenant.status !== "ok") return new Response("Not found", { status: 404 });
  const unread = await getUnreadCount(tenant.ctx);
  const latest = await listMyNotifications(tenant.ctx, { take: 8 });
  return Response.json({ unread, items: latest.rows }, { headers: { "Cache-Control": "private, no-store" } });
}
