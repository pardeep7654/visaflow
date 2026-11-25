import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface User {
    sessionId?: string;
  }

  interface Session {
    sessionId: string;
    user: { id: string } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    sid?: string;
  }
}
