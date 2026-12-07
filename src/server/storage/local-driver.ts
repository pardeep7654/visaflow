import "server-only";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { mkdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import { STORAGE_KEY_PATTERN, type Disposition, type StorageDriver } from "./types";

/**
 * Development / test driver: files on local disk, OUTSIDE the project folder.
 * Signed, expiring URLs point at /api/storage/local, which verifies the HMAC
 * before streaming bytes in or out. Refused in production (see env.ts).
 */

export type LocalToken =
  | { op: "put"; key: string; exp: number; contentType: string; contentLength: number }
  | { op: "get"; key: string; exp: number; contentType: string; disposition: Disposition; fileName: string };

export const LOCAL_STORAGE_ROUTE = "/api/storage/local";

function signingKey(secret: string): Buffer {
  // Derived key: a leaked storage URL signature reveals nothing about AUTH_SECRET.
  return Buffer.from(hkdfSync("sha256", secret, "visaflow", "local-storage-url-signing", 32));
}

export function signLocalToken(token: LocalToken, secret: string): string {
  const payload = Buffer.from(JSON.stringify(token)).toString("base64url");
  const mac = createHmac("sha256", signingKey(secret)).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

/** Returns the token when the signature is valid and it has not expired; otherwise null. */
export function verifyLocalToken(raw: string, secret: string, nowMs = Date.now()): LocalToken | null {
  const [payload, mac, extra] = raw.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", signingKey(secret)).update(payload).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const token = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as LocalToken;
    if (typeof token.exp !== "number" || token.exp * 1000 < nowMs) return null;
    if (!STORAGE_KEY_PATTERN.test(token.key)) return null;
    return token;
  } catch {
    return null;
  }
}

export function localFilePath(rootDir: string, key: string): string {
  if (!STORAGE_KEY_PATTERN.test(key)) throw new Error("Invalid storage key");
  const full = path.resolve(rootDir, ...key.split("/"));
  if (!full.startsWith(path.resolve(rootDir) + path.sep)) throw new Error("Invalid storage key");
  return full;
}

export function createLocalDriver(opts: { rootDir: string; secret: string }): StorageDriver {
  const url = (token: LocalToken) => `${LOCAL_STORAGE_ROUTE}?token=${signLocalToken(token, opts.secret)}`;
  const exp = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;

  return {
    name: "local",

    async createUploadUrl(key, { contentType, contentLength, expiresInSeconds }) {
      localFilePath(opts.rootDir, key);
      return { url: url({ op: "put", key, exp: exp(expiresInSeconds), contentType, contentLength }), headers: { "Content-Type": contentType } };
    },

    async createDownloadUrl(key, { contentType, disposition, fileName, expiresInSeconds }) {
      localFilePath(opts.rootDir, key);
      return url({ op: "get", key, exp: exp(expiresInSeconds), contentType, disposition, fileName });
    },

    async stat(key) {
      try {
        const s = await stat(localFilePath(opts.rootDir, key));
        return { size: s.size };
      } catch {
        return null;
      }
    },

    async readHead(key, bytes) {
      const handle = await open(localFilePath(opts.rootDir, key), "r");
      try {
        const buf = Buffer.alloc(bytes);
        const { bytesRead } = await handle.read(buf, 0, bytes, 0);
        return new Uint8Array(buf.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
    },

    async remove(key) {
      await rm(localFilePath(opts.rootDir, key), { force: true });
    },
  };
}

/** Writes an uploaded body to disk (used by the local storage route). */
export async function ensureParentDir(file: string) {
  await mkdir(path.dirname(file), { recursive: true });
}
