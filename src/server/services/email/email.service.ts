import "server-only";
import { Resend } from "resend";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { EmailMessage } from "./templates";

let client: Resend | undefined;

function getClient(): Resend | null {
  const { RESEND_API_KEY } = env();
  if (!RESEND_API_KEY) return null;
  client ??= new Resend(RESEND_API_KEY);
  return client;
}

/**
 * Sends a transactional email via Resend. In development without an API key
 * the message is printed to the server console (the only place a raw link is
 * ever printed; production requires RESEND_API_KEY — see env.ts).
 *
 * Returns false on failure; callers decide whether that is fatal. Email
 * failures are logged without recipient addresses.
 */
export async function sendEmail(to: string, message: EmailMessage): Promise<boolean> {
  const resend = getClient();
  if (!resend) {
    if (env().NODE_ENV === "production") return false;
    const outbox = process.env.MAIL_OUTBOX_DIR;
    if (outbox) {
      // Dev/E2E only: write to a local folder that tests can read.
      const { mkdir, writeFile } = await import("node:fs/promises");
      const path = await import("node:path");
      await mkdir(outbox, { recursive: true });
      const file = path.join(outbox, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
      await writeFile(file, JSON.stringify({ to, ...message }), "utf8");
      return true;
    }
    console.info(
      `\n──────── DEV EMAIL (not sent) ────────\nTo: ${to}\nSubject: ${message.subject}\n\n${message.text}\n──────────────────────────────────────\n`,
    );
    return true;
  }

  try {
    const { error } = await resend.emails.send({
      from: env().EMAIL_FROM,
      to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      // Template tag: enables per-template delivery analytics in Resend.
      tags: [{ name: "template", value: message.template }],
    });
    if (error) {
      logger.error("email.send_failed", undefined, { template: message.template, reason: error.name });
      return false;
    }
    return true;
  } catch (err) {
    logger.error("email.send_failed", err, { template: message.template });
    return false;
  }
}
