/**
 * Minimal local stand-in for the Anthropic Messages API, used ONLY by E2E.
 *
 * The production build points ANTHROPIC_BASE_URL (an official SDK setting) here,
 * so the real provider (src/server/ai/anthropic-provider.ts) and the real SDK
 * make real HTTP requests that never leave the machine. The reply is chosen from
 * the structured-output schema's property names. Every request body is written
 * to AI_OUTBOX_DIR so specs can check what would have been sent.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { AI_OUTBOX_DIR } from "../../playwright.config";

const PORT = Number(process.env.E2E_ANTHROPIC_PORT ?? 3196);
mkdirSync(AI_OUTBOX_DIR, { recursive: true });
let seq = 0;

function reply(schemaProps: string[]): unknown {
  const has = (k: string) => schemaProps.includes(k);
  if (has("keyPoints")) return { summary: "E2E summary: enquiry about studying in Canada.", keyPoints: ["Interested in the September intake"], nextSteps: ["Book an IELTS date"] };
  if (has("nextAction")) return { priority: "URGENT", score: 88, reasons: ["Intake is close"], nextAction: "Call today" };
  if (has("body")) return { subject: null, body: "Sat Sri Akal! E2E draft: following up on your Canada plans." };
  if (has("nationality")) return { kind: "PASSPORT", fullName: "E2E PERSON", nationality: "INDIAN", dateOfBirth: "2003-04-05", issueDate: "2022-01-10", expiryDate: "2032-01-09", placeOfIssue: "CHANDIGARH", issuingCountry: "India", confidenceNotes: [] };
  return { kind: "ENGLISH_TEST", testType: "IELTS_ACADEMIC", candidateName: "E2E PERSON", testDate: "2026-10-01", overall: 7, listening: 7.5, reading: 6.5, writing: 6.5, speaking: 7, confidenceNotes: [] };
}

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method === "POST" && req.url?.startsWith("/v1/messages")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const json = (o: unknown, status = 200) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(o));
      // SDK 1.x sends "Authorization: Bearer <key>"; older versions send x-api-key.
      if (!req.headers["x-api-key"] && !req.headers.authorization?.startsWith("Bearer ")) return json({ type: "error", error: { type: "authentication_error", message: "missing key" } }, 401);
      try {
        const msg = JSON.parse(body) as { model: string; output_config?: { format?: { schema?: { properties?: Record<string, unknown> } } } };
        seq += 1;
        mkdirSync(AI_OUTBOX_DIR, { recursive: true });
        writeFileSync(path.join(AI_OUTBOX_DIR, `${Date.now()}-${String(seq).padStart(5, "0")}.json`), body, "utf8");
        const props = Object.keys(msg.output_config?.format?.schema?.properties ?? {});
        json({
          id: `msg_e2e_${seq}`,
          type: "message",
          role: "assistant",
          model: msg.model,
          content: [{ type: "text", text: JSON.stringify(reply(props)) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1500, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        });
      } catch {
        json({ type: "error", error: { type: "invalid_request_error", message: "bad json" } }, 400);
      }
    });
    return;
  }
  res.writeHead(404).end();
}).listen(PORT, "127.0.0.1", () => console.log(`mock Anthropic API listening on ${PORT}`));
