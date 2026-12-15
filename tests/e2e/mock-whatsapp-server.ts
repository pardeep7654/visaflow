/**
 * Minimal local stand-in for the WhatsApp Cloud API (Graph API), used ONLY by E2E.
 *
 * The production build points WHATSAPP_API_BASE_URL here, so the real adapter
 * (src/server/notifications/whatsapp-api.ts) sends real HTTP requests that never
 * leave the machine. Each accepted message is written to WHATSAPP_OUTBOX_DIR.
 * Recipients ending in 0000 are rejected as undeliverable (error 131026).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { WHATSAPP_OUTBOX_DIR } from "../../playwright.config";

const PORT = Number(process.env.E2E_WHATSAPP_PORT ?? 3197);
mkdirSync(WHATSAPP_OUTBOX_DIR, { recursive: true });
let seq = 0;

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  const m = req.method === "POST" ? req.url?.match(/^\/(v\d+\.\d+)\/(\d+)\/messages$/) : null;
  if (m) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const json = (o: unknown, status = 200) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(o));
      if (!req.headers.authorization?.startsWith("Bearer ")) return json({ error: { code: 190, message: "Invalid OAuth access token." } }, 401);
      try {
        const msg = JSON.parse(body) as { to: string; type: string; template?: { name: string; language: { code: string }; components?: { parameters: { text: string }[] }[] } };
        if (msg.type !== "template" || !msg.template) return json({ error: { code: 131047, message: "Re-engagement message" } }, 400);
        if (msg.to.endsWith("0000")) return json({ error: { code: 131026, message: "Message undeliverable" } }, 400);
        seq += 1;
        const id = `wamid.E2E${Date.now()}${seq}`;
        mkdirSync(WHATSAPP_OUTBOX_DIR, { recursive: true });
        writeFileSync(
          path.join(WHATSAPP_OUTBOX_DIR, `${Date.now()}-${String(seq).padStart(5, "0")}.json`),
          JSON.stringify({ id, phoneNumberId: m[2], to: msg.to, template: msg.template.name, language: msg.template.language.code, params: msg.template.components?.[0]?.parameters.map((p) => p.text) ?? [] }),
          "utf8",
        );
        json({ messaging_product: "whatsapp", contacts: [{ input: msg.to, wa_id: msg.to }], messages: [{ id }] });
      } catch {
        json({ error: { code: 100, message: "Invalid parameter" } }, 400);
      }
    });
    return;
  }
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1", () => console.log(`mock WhatsApp API listening on ${PORT}`));
