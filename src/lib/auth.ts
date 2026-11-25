import "server-only";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { logger } from "@/lib/logger";
import { loginSchema } from "@/lib/validations/auth";
import { getRequestMeta } from "@/lib/security/request-meta";
import { authenticate } from "@/server/services/auth.service";
import { SESSION_MAX_AGE_SECONDS, createSession, revokeSession } from "@/server/services/session.service";

/** Carries a machine-readable reason to the login action (`error.code`). */
class LoginError extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

/**
 * Auth.js configuration.
 *
 * Strategy: Credentials provider + encrypted JWT cookie that carries ONLY the
 * user id and a server-side session id (`sid`). The Session table is the
 * source of truth: `getCurrentUser()` (src/server/auth/session.ts) re-checks
 * it on every request, so logout / password reset / suspension take effect
 * immediately even though the cookie is stateless.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS, updateAge: 24 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  trustHost: true,
  logger: {
    // Failed logins are expected user behaviour (already audited in AuditLog);
    // don't report them as server errors. Everything else goes to our redacting logger.
    error(error) {
      if (error instanceof CredentialsSignin) return;
      logger.error("authjs.error", error, { type: (error as { type?: string }).type });
    },
    warn(code) {
      logger.warn("authjs.warning", { code });
    },
    debug() {},
  },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) throw new LoginError("invalid_credentials");

        const meta = await getRequestMeta();
        const result = await authenticate(parsed.data.email, parsed.data.password, meta);
        if (!result.ok) throw new LoginError(result.reason);

        const sessionId = await createSession(result.user.id, meta);
        return { id: result.user.id, name: result.user.name, email: result.user.email, sessionId };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.sid = user.sessionId;
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      session.sessionId = typeof token.sid === "string" ? token.sid : "";
      return session;
    },
  },
  events: {
    async signOut(message) {
      // Covers sign-outs that bypass our logout action (e.g. /api/auth/signout).
      if ("token" in message && message.token && typeof message.token.sid === "string") {
        await revokeSession(message.token.sid);
      }
    },
  },
});
