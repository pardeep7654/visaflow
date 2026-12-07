import { createReadStream, createWriteStream } from "node:fs";
import { rename, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { env } from "@/lib/env";
import { localStorageRoot } from "@/server/storage";
import { ensureParentDir, localFilePath, verifyLocalToken } from "@/server/storage/local-driver";
import { contentDisposition } from "@/server/storage/types";

/**
 * Development/test stand-in for a private bucket. Every request must carry a
 * valid, unexpired HMAC-signed token minted by the app after its permission
 * checks; there is no other way in. Disabled unless STORAGE_DRIVER=local
 * (which production refuses).
 */

const notFound = () => new Response("Not found", { status: 404 });

function tokenFrom(req: Request) {
  if (env().STORAGE_DRIVER !== "local") return null;
  const raw = new URL(req.url).searchParams.get("token");
  return raw ? verifyLocalToken(raw, env().AUTH_SECRET) : null;
}

export async function PUT(req: Request) {
  const token = tokenFrom(req);
  if (!token || token.op !== "put") return new Response("Forbidden", { status: 403 });
  if ((req.headers.get("content-type") ?? "") !== token.contentType) return new Response("Content-Type mismatch", { status: 400 });
  if (!req.body) return new Response("Empty body", { status: 400 });

  const file = localFilePath(localStorageRoot(), token.key);
  await ensureParentDir(file);
  const temp = `${file}.part`;
  let written = 0;
  try {
    const out = createWriteStream(temp);
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      written += value.byteLength;
      if (written > token.contentLength) {
        await reader.cancel();
        out.destroy();
        await rm(temp, { force: true });
        return new Response("Too large", { status: 413 });
      }
      if (!out.write(value)) await new Promise<void>((resolve) => out.once("drain", () => resolve()));
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    await rename(temp, file);
  } catch {
    await rm(temp, { force: true });
    return new Response("Upload failed", { status: 500 });
  }
  return new Response(null, { status: 200 });
}

export async function GET(req: Request) {
  const token = tokenFrom(req);
  if (!token || token.op !== "get") return notFound();
  const file = localFilePath(localStorageRoot(), token.key);
  const info = await stat(file).catch(() => null);
  if (!info) return notFound();
  const body = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
  return new Response(body, {
    headers: {
      "Content-Type": token.contentType,
      "Content-Length": String(info.size),
      "Content-Disposition": contentDisposition(token.disposition, token.fileName),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // Uploaded content never runs with the app's privileges.
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Referrer-Policy": "no-referrer",
    },
  });
}
