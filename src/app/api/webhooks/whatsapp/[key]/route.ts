import { handleWebhook, verifyWebhookSubscription } from "@/server/notifications/whatsapp-webhook";

/**
 * WhatsApp Cloud API webhook for one agency (the key is in the URL shown in
 * Settings → WhatsApp). GET = Meta's subscription handshake; POST = signed
 * delivery statuses and inbound messages.
 */
export async function GET(req: Request, { params }: RouteContext<"/api/webhooks/whatsapp/[key]">) {
  const { key } = await params;
  const q = new URL(req.url).searchParams;
  const challenge = await verifyWebhookSubscription(key, q.get("hub.mode"), q.get("hub.verify_token"), q.get("hub.challenge"));
  return challenge ? new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } }) : new Response("Forbidden", { status: 403 });
}

export async function POST(req: Request, { params }: RouteContext<"/api/webhooks/whatsapp/[key]">) {
  const { key } = await params;
  const raw = await req.text();
  if (raw.length > 1_000_000) return new Response("Payload too large", { status: 413 });
  const status = await handleWebhook(key, raw, req.headers.get("x-hub-signature-256"));
  return new Response(status === 200 ? "OK" : "Rejected", { status });
}
