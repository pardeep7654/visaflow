import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Application-level encryption for sensitive personal data (passport numbers).
 *
 * - AES-256-GCM (authenticated): tampering is detected on decrypt.
 * - A fresh 96-bit IV per value.
 * - Associated data binds each ciphertext to its record (e.g. agencyId +
 *   studentId), so a ciphertext copied onto another student fails to decrypt.
 * - Versioned keys enable rotation:
 *     PII_ENCRYPTION_KEY           = "v<N>:<base64 32-byte key>"   (current; used to encrypt)
 *     PII_ENCRYPTION_PREVIOUS_KEYS = "v<M>:<base64>,v<K>:<base64>" (optional; decrypt only)
 *   Stored format: "v<N>:<iv>:<tag>:<ciphertext>" (base64url parts).
 *
 * Keys come from the environment only; they are never logged or stored in the DB.
 */

type Key = { version: number; key: Buffer };

function parseKey(spec: string, name: string): Key {
  const m = spec.trim().match(/^v(\d+):([A-Za-z0-9+/=_-]+)$/);
  if (!m) throw new Error(`${name} must look like "v1:<base64 32-byte key>"`);
  const key = Buffer.from(m[2]!, m[2]!.includes("-") || m[2]!.includes("_") ? "base64url" : "base64");
  if (key.length !== 32) throw new Error(`${name} must decode to exactly 32 bytes`);
  return { version: Number(m[1]), key };
}

let cache: { current: Key; all: Map<number, Buffer>; source: string } | undefined;

function keys() {
  const currentSpec = process.env.PII_ENCRYPTION_KEY;
  const previousSpec = process.env.PII_ENCRYPTION_PREVIOUS_KEYS ?? "";
  const source = `${currentSpec}|${previousSpec}`;
  if (cache && cache.source === source) return cache;
  if (!currentSpec) {
    throw new Error("PII_ENCRYPTION_KEY is not set. Generate one with: node -e \"console.log('v1:'+require('crypto').randomBytes(32).toString('base64'))\"");
  }
  const current = parseKey(currentSpec, "PII_ENCRYPTION_KEY");
  const all = new Map<number, Buffer>([[current.version, current.key]]);
  for (const part of previousSpec.split(",").map((p) => p.trim()).filter(Boolean)) {
    const k = parseKey(part, "PII_ENCRYPTION_PREVIOUS_KEYS");
    if (!all.has(k.version)) all.set(k.version, k.key);
  }
  cache = { current, all, source };
  return cache;
}

export function currentPiiKeyVersion(): number {
  return keys().current.version;
}

export function encryptPii(plaintext: string, associatedData: string): { ciphertext: string; keyVersion: number } {
  const { current } = keys();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", current.key, iv);
  cipher.setAAD(Buffer.from(associatedData, "utf8"));
  const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: `v${current.version}:${iv.toString("base64url")}:${tag.toString("base64url")}:${data.toString("base64url")}`,
    keyVersion: current.version,
  };
}

export function decryptPii(ciphertext: string, associatedData: string): string {
  const m = ciphertext.match(/^v(\d+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/);
  if (!m) throw new Error("Malformed encrypted value");
  const key = keys().all.get(Number(m[1]));
  if (!key) throw new Error(`No decryption key for version v${m[1]}`);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(m[2]!, "base64url"));
  decipher.setAAD(Buffer.from(associatedData, "utf8"));
  decipher.setAuthTag(Buffer.from(m[3]!, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(m[4]!, "base64url")), decipher.final()]).toString("utf8");
}

/** Associated data for an agency's WhatsApp Cloud API access token / app secret (Phase 6). */
export const whatsappTokenAad = (agencyId: string) => `whatsapp-token:${agencyId}`;
export const whatsappSecretAad = (agencyId: string) => `whatsapp-app-secret:${agencyId}`;

/** Associated data used for passport numbers. */
export function passportAad(agencyId: string, studentId: string): string {
  return `passport:${agencyId}:${studentId}`;
}

/** "X1234567" → "••••4567" style mask from the stored last 4 characters. */
export function maskFromLast4(last4: string): string {
  return `••••${last4}`;
}
