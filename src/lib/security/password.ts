import "server-only";
import { hash, verify } from "@node-rs/argon2";

/**
 * Argon2id parameters — OWASP recommended minimum (m=19 MiB, t=2, p=1).
 * `algorithm: 2` is Argon2id; the package exports it as an ambient const enum
 * which cannot be imported under `isolatedModules`.
 */
const ARGON2_OPTIONS = {
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    // Malformed hash: treat as mismatch, never throw details to callers.
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Burns comparable CPU time when the user does not exist, so login response
 * time does not reveal whether an email is registered.
 */
export async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= hashPassword("visaflow-timing-equaliser-not-a-real-password");
  await verifyPassword(await dummyHash, password);
}
