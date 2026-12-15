import { cn } from "@/lib/utils";

type Message = { id: string; direction: "OUTBOUND" | "INBOUND"; body: string | null; templateName: string | null; status: string; errorTitle: string | null; createdAt: Date };

const dt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const STATUS: Record<string, string> = { SENT: "Sent", DELIVERED: "Delivered", READ: "Read", FAILED: "Failed", RECEIVED: "Received" };

/** Read-only WhatsApp message history for a lead or student (template sends, status updates, replies). */
export function WhatsAppHistory({ messages }: { messages: Message[] }) {
  if (!messages.length) {
    return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No WhatsApp messages yet. Messages are sent automatically from approved templates when the client has given WhatsApp consent.</p>;
  }
  return (
    <ul className="grid gap-2" aria-label="WhatsApp messages">
      {messages.map((m) => (
        <li key={m.id} data-testid="whatsapp-message" className={cn("max-w-[85%] rounded-xl border px-3 py-2 text-sm shadow-xs", m.direction === "OUTBOUND" ? "ml-auto bg-primary/5" : "bg-card")}>
          <p className="whitespace-pre-wrap break-words">{m.body ?? (m.templateName ? `Template: ${m.templateName}` : "—")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {m.direction === "OUTBOUND" ? "Sent by agency" : "Reply from client"} · {dt.format(m.createdAt)} · <span className={cn(m.status === "FAILED" && "text-destructive")}>{STATUS[m.status] ?? m.status}</span>
            {m.errorTitle ? ` (${m.errorTitle})` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}
