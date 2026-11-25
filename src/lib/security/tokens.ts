import { createHash, randomBytes } from "node:crypto";

/** 256-bit URL-safe random token, suitable for email links. */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Tokens are stored only as SHA-256 hashes so a DB leak cannot be replayed. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
