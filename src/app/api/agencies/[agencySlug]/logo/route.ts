import { resolveTenant } from "@/lib/tenant";
import { getAgencyLogo } from "@/server/services/agency-settings.service";

/**
 * Serves an agency's logo to its ACTIVE members only. Non-members, anonymous
 * users and agencies without a logo all receive the same 404.
 */
export async function GET(_req: Request, { params }: RouteContext<"/api/agencies/[agencySlug]/logo">) {
  const { agencySlug } = await params;
  const tenant = await resolveTenant(agencySlug);
  if (tenant.status !== "ok") return new Response("Not found", { status: 404 });

  const logo = await getAgencyLogo(tenant.ctx);
  if (!logo) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(logo.data), {
    headers: {
      "Content-Type": logo.mimeType,
      "Content-Length": String(logo.data.byteLength),
      // Private: never cached by shared caches/CDNs. URLs carry ?v=<updatedAt> for busting.
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    },
  });
}
