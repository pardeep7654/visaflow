import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { validateSession, type SessionUser } from "@/server/services/session.service";

/**
 * Data Access Layer entry point for identity. Decodes the Auth.js cookie and
 * re-validates the server-side session row. Memoised per request.
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  if (!session?.sessionId || !session.user?.id) return null;
  const user = await validateSession(session.sessionId);
  // Defence in depth: the cookie's user must match the session row's user.
  if (!user || user.id !== session.user.id) return null;
  return user;
});

/** Redirects to /login when there is no valid session. */
export async function requireUser(callbackUrl?: string): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(callbackUrl ? `/login?callbackUrl=${encodeURIComponent(callbackUrl)}` : "/login");
  }
  return user;
}
