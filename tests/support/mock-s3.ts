/**
 * Minimal S3-compatible object store for TESTS ONLY (path-style URLs:
 * /<bucket>/<key>). It lets the real AWS SDK driver run end to end without
 * cloud credentials: presigned PUT/GET (with expiry enforced), HEAD, ranged
 * GET, DELETE and browser CORS. Signatures are NOT verified — the app's own
 * signing is covered by the AWS SDK; this mock only stands in for the bucket.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

type StoredObject = { body: Buffer; contentType: string };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, HEAD, DELETE",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "ETag",
};

function xmlError(res: ServerResponse, status: number, code: string) {
  res.writeHead(status, { ...CORS, "Content-Type": "application/xml" });
  res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`);
}

/** Presigned URLs carry X-Amz-Date (yyyymmddThhmmssZ) and X-Amz-Expires (seconds). */
function presignExpired(url: URL): boolean {
  const date = url.searchParams.get("X-Amz-Date");
  const expires = url.searchParams.get("X-Amz-Expires");
  if (!date || !expires) return false;
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date);
  if (!m) return true;
  const signedAt = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  return Date.now() > signedAt + Number(expires) * 1000;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function startMockS3(port: number): Promise<{ server: Server; objects: Map<string, StoredObject>; close: () => Promise<void> }> {
  const objects = new Map<string, StoredObject>();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200).end("ok");
      return;
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS).end();
      return;
    }
    const key = decodeURIComponent(url.pathname.replace(/^\/+/, "")); // "<bucket>/<key>"
    if (!key.includes("/")) return xmlError(res, 400, "InvalidRequest");
    if (presignExpired(url)) return xmlError(res, 403, "AccessDenied");

    if (req.method === "PUT") {
      const body = await readBody(req);
      objects.set(key, { body, contentType: req.headers["content-type"] ?? "application/octet-stream" });
      res.writeHead(200, { ...CORS, ETag: `"${body.length}"` }).end();
      return;
    }
    const obj = objects.get(key);
    if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204, CORS).end();
      return;
    }
    if (!obj) {
      if (req.method === "HEAD") return void res.writeHead(404, CORS).end();
      return xmlError(res, 404, "NoSuchKey");
    }
    const headers: Record<string, string> = {
      ...CORS,
      "Content-Type": url.searchParams.get("response-content-type") ?? obj.contentType,
      "Accept-Ranges": "bytes",
      ETag: `"${obj.body.length}"`,
      "Last-Modified": new Date().toUTCString(),
    };
    const disposition = url.searchParams.get("response-content-disposition");
    if (disposition) headers["Content-Disposition"] = disposition;
    if (req.method === "HEAD") {
      res.writeHead(200, { ...headers, "Content-Length": String(obj.body.length) }).end();
      return;
    }
    if (req.method === "GET") {
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(range[2] ? Number(range[2]) : obj.body.length - 1, obj.body.length - 1);
        const slice = obj.body.subarray(start, end + 1);
        res.writeHead(206, { ...headers, "Content-Length": String(slice.length), "Content-Range": `bytes ${start}-${end}/${obj.body.length}` });
        res.end(slice);
        return;
      }
      res.writeHead(200, { ...headers, "Content-Length": String(obj.body.length) });
      res.end(obj.body);
      return;
    }
    xmlError(res, 405, "MethodNotAllowed");
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () =>
      resolve({ server, objects, close: () => new Promise<void>((r) => server.close(() => r())) }),
    );
  });
}
