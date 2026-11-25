import "server-only";
import { headers } from "next/headers";

export type RequestMeta = {
  ipAddress: string | null;
  userAgent: string | null;
};

/** Client IP and user agent for rate limiting and audit trails. */
export async function getRequestMeta(): Promise<RequestMeta> {
  try {
    const h = await headers();
    // On Vercel / behind a trusted proxy the left-most x-forwarded-for entry is the client.
    const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
    const ipAddress = forwarded || h.get("x-real-ip") || null;
    const userAgent = h.get("user-agent")?.slice(0, 512) ?? null;
    return { ipAddress, userAgent };
  } catch {
    // Outside a request scope (e.g. scripts/tests).
    return { ipAddress: null, userAgent: null };
  }
}
