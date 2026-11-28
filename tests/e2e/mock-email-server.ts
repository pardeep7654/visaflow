/**
 * Minimal local stand-in for the Resend HTTP API, used ONLY by E2E tests.
 *
 * The app runs as a real production build and sends email through the real
 * Resend SDK; E2E points the SDK at this server via RESEND_BASE_URL (an
 * official SDK setting). Each email is written to MAIL_OUTBOX_DIR so tests can
 * follow verification / invitation links, using the production email code path.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { MAIL_OUTBOX_DIR } from "../../playwright.config";

const PORT = Number(process.env.E2E_MAIL_PORT ?? 3199);
mkdirSync(MAIL_OUTBOX_DIR, { recursive: true });
let seq = 0;

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method === "POST" && req.url?.startsWith("/emails")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const email = JSON.parse(body) as { to: string | string[]; subject: string; text?: string; tags?: { name: string; value: string }[] };
        const to = Array.isArray(email.to) ? email.to[0] : email.to;
        const template = email.tags?.find((t) => t.name === "template")?.value ?? "unknown";
        seq += 1;
        // Global setup may clear the outbox after this server started.
        mkdirSync(MAIL_OUTBOX_DIR, { recursive: true });
        const file = path.join(MAIL_OUTBOX_DIR, `${Date.now()}-${String(seq).padStart(5, "0")}.json`);
        writeFileSync(file, JSON.stringify({ to, template, subject: email.subject, text: email.text ?? "" }), "utf8");
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: `mock_${seq}` }));
      } catch {
        res.writeHead(422, { "Content-Type": "application/json" }).end(JSON.stringify({ name: "validation_error", message: "Invalid JSON" }));
      }
    });
    return;
  }
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1", () => console.log(`mock email API listening on ${PORT}`));
