import "server-only";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { INSTALMENT_STATUS_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/finance/constants";
import { formatAmount, toPaise } from "@/lib/finance/money";
import type { InvoiceDetail } from "@/server/services/invoice.service";
import type { getPaymentForReceipt } from "@/server/services/payment.service";

/*
 * Server-side invoice and receipt PDFs (pdf-lib, standard fonts). Content comes
 * from the IMMUTABLE snapshots stored at issue, so a PDF downloaded later is
 * identical to the original. Standard PDF fonts can't draw "₹" or non-Latin
 * scripts: amounts are printed with "INR" and unsupported characters as "?".
 */

type Seller = { name?: string; tradeName?: string; gstin?: string | null; address?: string; state?: string; phone?: string; email?: string; bankDetails?: string | null; upiId?: string | null; footerNote?: string | null };
type Buyer = { name?: string; reference?: string; address?: string; state?: string | null; phone?: string; email?: string | null };

const A4: [number, number] = [595.28, 841.89];
const M = 40;
const INK = rgb(0.1, 0.12, 0.2);
const MUTED = rgb(0.42, 0.45, 0.52);
const LINE = rgb(0.85, 0.87, 0.9);
const BRAND = rgb(0.09, 0.2, 0.45);

/** Characters the standard (WinAnsi) fonts can encode; others become "?". */
function safe(text: string | null | undefined): string {
  return (text ?? "").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "?");
}

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const d = (date: Date | null | undefined) => (date ? dateFmt.format(date) : "-");
const money = (v: { toString(): string } | number) => formatAmount(typeof v === "number" ? v : toPaise(v));

// Indian-system amount in words ("Twenty Nine Thousand Five Hundred Rupees Only").
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function under1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const rest = r < 20 ? ONES[r]! : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ""}`;
  return [h ? `${ONES[h]} Hundred` : "", rest].filter(Boolean).join(" ");
}
/** Whole number in Indian-system words (crore, lakh, thousand). */
function numberWords(n: number): string {
  if (n === 0) return "";
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  return [
    crore ? `${numberWords(crore)} Crore` : "",
    lakh ? `${under1000(lakh)} Lakh` : "",
    thousand ? `${under1000(thousand)} Thousand` : "",
    rest ? under1000(rest) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const p = paise % 100;
  if (rupees === 0 && p === 0) return "Zero Rupees Only";
  const r = rupees ? `${numberWords(rupees)} Rupees` : "";
  const ps = p ? `${r ? " and " : ""}${under1000(p)} Paise` : "";
  return `${r}${ps} Only`;
}

class Writer {
  page: PDFPage;
  y: number;
  constructor(
    private doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
  ) {
    this.page = doc.addPage(A4);
    this.y = A4[1] - M;
  }
  ensure(space: number) {
    if (this.y - space < M + 40) {
      this.page = this.doc.addPage(A4);
      this.y = A4[1] - M;
    }
  }
  text(t: string, x: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; align?: "left" | "right"; maxWidth?: number } = {}) {
    const size = opts.size ?? 9;
    const font = opts.bold ? this.bold : this.font;
    let s = safe(t);
    if (opts.maxWidth) while (s.length > 1 && font.widthOfTextAtSize(s, size) > opts.maxWidth) s = s.slice(0, -1);
    const w = font.widthOfTextAtSize(s, size);
    this.page.drawText(s, { x: opts.align === "right" ? x - w : x, y: this.y, size, font, color: opts.color ?? INK });
  }
  /** Wraps text into lines that fit `width`. */
  wrap(t: string, width: number, size = 9, bold = false): string[] {
    const font = bold ? this.bold : this.font;
    const out: string[] = [];
    for (const para of safe(t).split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) line = next;
        else {
          if (line) out.push(line);
          line = word;
        }
      }
      out.push(line);
    }
    return out;
  }
  rule(color = LINE) {
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.7, color });
  }
  down(n: number) {
    this.y -= n;
  }
}

async function newDoc(title: string) {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(title));
  doc.setProducer("VisaFlow CRM");
  doc.setCreator("VisaFlow CRM");
  return { doc, w: new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)) };
}

function partyBlock(w: Writer, x: number, label: string, lines: (string | null | undefined)[], width: number) {
  const startY = w.y;
  w.text(label, x, { size: 8, color: MUTED, bold: true });
  w.down(13);
  for (const l of lines.filter(Boolean) as string[]) {
    for (const wrapped of w.wrap(l, width)) {
      w.text(wrapped, x, { size: 9 });
      w.down(12);
    }
  }
  const used = startY - w.y;
  w.y = startY;
  return used;
}

function footer(w: Writer, seller: Seller) {
  w.ensure(80);
  w.down(10);
  if (seller.bankDetails || seller.upiId) {
    w.text("Payment details", M, { bold: true, size: 9 });
    w.down(12);
    for (const l of w.wrap([seller.bankDetails, seller.upiId ? `UPI: ${seller.upiId}` : null].filter(Boolean).join("\n"), A4[0] - 2 * M)) {
      w.text(l, M, { size: 8.5 });
      w.down(11);
    }
  }
  if (seller.footerNote) {
    w.down(4);
    for (const l of w.wrap(seller.footerNote, A4[0] - 2 * M, 8)) {
      w.text(l, M, { size: 8, color: MUTED });
      w.down(10);
    }
  }
  w.down(6);
  w.text("This is a computer-generated document.", M, { size: 7.5, color: MUTED });
}

// -----------------------------------------------------------------------------
// Invoice
// -----------------------------------------------------------------------------

export async function renderInvoicePdf(inv: InvoiceDetail): Promise<Uint8Array> {
  const seller = (inv.sellerSnapshot ?? {}) as Seller;
  const buyer = (inv.buyerSnapshot ?? {}) as Buyer;
  const { doc, w } = await newDoc(`${inv.documentTitle ?? "Invoice"} ${inv.number ?? ""}`);
  const right = A4[0] - M;

  // Heading
  w.text(inv.documentTitle ?? "Invoice", M, { size: 18, bold: true, color: BRAND });
  w.text(inv.number ?? "DRAFT", right, { size: 11, bold: true, align: "right" });
  w.down(16);
  w.text(`Date: ${d(inv.issueDate)}   Due: ${d(inv.dueDate)}`, right, { size: 8.5, color: MUTED, align: "right" });
  w.down(22);

  // Parties
  const colW = (A4[0] - 2 * M - 20) / 2;
  const used = Math.max(
    partyBlock(w, M, "FROM", [seller.name, seller.tradeName && seller.tradeName !== seller.name ? seller.tradeName : null, seller.address, seller.state, seller.gstin ? `GSTIN: ${seller.gstin}` : null, [seller.phone, seller.email].filter(Boolean).join(" · ")], colW),
    partyBlock(w, M + colW + 20, "BILL TO", [buyer.name, buyer.reference ? `Client ref: ${buyer.reference}` : null, buyer.address, buyer.state, [buyer.phone, buyer.email].filter(Boolean).join(" · ")], colW),
  );
  w.down(used + 6);
  if (inv.placeOfSupply && inv.gstType !== "NONE") {
    w.text(`Place of supply: ${inv.placeOfSupply}`, M, { size: 8.5, color: MUTED });
    w.down(14);
  }

  // Items table
  const gst = inv.gstType;
  const cols =
    gst === "INTRA_STATE"
      ? [{ k: "#", x: M, w: 18 }, { k: "Description", x: M + 18, w: 150 }, { k: "SAC", x: M + 170, w: 40 }, { k: "Qty", x: M + 250, r: true }, { k: "Rate", x: M + 300, r: true }, { k: "Taxable", x: M + 355, r: true }, { k: "CGST", x: M + 405, r: true }, { k: "SGST", x: M + 455, r: true }, { k: "Total", x: right, r: true }]
      : gst === "INTER_STATE"
        ? [{ k: "#", x: M, w: 18 }, { k: "Description", x: M + 18, w: 180 }, { k: "SAC", x: M + 200, w: 40 }, { k: "Qty", x: M + 280, r: true }, { k: "Rate", x: M + 335, r: true }, { k: "Taxable", x: M + 395, r: true }, { k: "IGST", x: M + 455, r: true }, { k: "Total", x: right, r: true }]
        : [{ k: "#", x: M, w: 18 }, { k: "Description", x: M + 18, w: 250 }, { k: "SAC", x: M + 270, w: 40 }, { k: "Qty", x: M + 360, r: true }, { k: "Rate", x: M + 430, r: true }, { k: "Amount", x: right, r: true }];
  w.rule(INK);
  w.down(12);
  for (const c of cols) w.text(c.k, c.x, { size: 8, bold: true, align: c.r ? "right" : "left" });
  w.down(6);
  w.rule();
  w.down(12);
  const descW = cols.find((c) => c.k === "Description")!.w!;
  for (const [i, item] of inv.items.entries()) {
    const lines = w.wrap(item.description, descW - 4);
    w.ensure(12 * lines.length + 10);
    const pct = (v: { toString(): string }) => `${Number(v.toString())}%`;
    const values: Record<string, string> = {
      "#": String(i + 1),
      SAC: item.sacCode ?? "",
      Qty: String(Number(item.quantity.toString())),
      Rate: money(item.unitPrice),
      Taxable: money(item.taxableValue),
      CGST: `${money(item.cgstAmount)} (${pct(item.cgstRate)})`,
      SGST: `${money(item.sgstAmount)} (${pct(item.sgstRate)})`,
      IGST: `${money(item.igstAmount)} (${pct(item.igstRate)})`,
      Total: money(item.lineTotal),
      Amount: money(item.lineTotal),
    };
    for (const c of cols) {
      if (c.k === "Description") continue;
      w.text(values[c.k] ?? "", c.x, { size: c.k === "CGST" || c.k === "SGST" || c.k === "IGST" ? 7.5 : 8.5, align: c.r ? "right" : "left" });
    }
    for (const [j, l] of lines.entries()) {
      w.text(l, cols[1]!.x, { size: 8.5 });
      if (j < lines.length - 1) w.down(11);
    }
    w.down(8);
    w.rule();
    w.down(12);
  }

  // Totals
  w.ensure(140);
  const totals: [string, string, boolean?][] = [["Subtotal", money(inv.subtotal)]];
  if (gst === "INTRA_STATE") totals.push(["CGST", money(inv.cgstTotal)], ["SGST", money(inv.sgstTotal)]);
  if (gst === "INTER_STATE") totals.push(["IGST", money(inv.igstTotal)]);
  totals.push(["Total (INR)", money(inv.total), true]);
  const net = toPaise(inv.amountPaid) - toPaise(inv.amountRefunded);
  if (toPaise(inv.amountPaid) > 0) totals.push(["Paid", money(inv.amountPaid)]);
  if (toPaise(inv.amountRefunded) > 0) totals.push(["Refunded", money(inv.amountRefunded)]);
  if (inv.status !== "VOID") totals.push(["Balance due", money(toPaise(inv.total) - net), true]);
  for (const [label, value, strong] of totals) {
    w.text(label, right - 150, { size: 9, bold: !!strong });
    w.text(value, right, { size: 9, bold: !!strong, align: "right" });
    w.down(13);
  }
  w.down(2);
  for (const l of w.wrap(`Amount in words: ${amountInWords(toPaise(inv.total))}`, A4[0] - 2 * M, 8.5)) {
    w.text(l, M, { size: 8.5, color: MUTED });
    w.down(11);
  }

  // Instalments
  if (inv.instalments.length) {
    w.ensure(30 + inv.instalments.length * 13);
    w.down(8);
    w.text("Instalment schedule", M, { bold: true, size: 9 });
    w.down(13);
    for (const ins of inv.instalments) {
      w.text(`${ins.seq}. Due ${d(ins.dueDate)}`, M, { size: 8.5 });
      w.text(`INR ${money(ins.amount)}`, M + 260, { size: 8.5, align: "right" });
      w.text(`${INSTALMENT_STATUS_LABELS[ins.status]}${toPaise(ins.paidAmount) > 0 && ins.status !== "PAID" ? ` (paid ${money(ins.paidAmount)})` : ""}`, M + 280, { size: 8.5, color: MUTED });
      w.down(12);
    }
  }

  if (inv.status === "VOID") {
    for (const page of doc.getPages()) {
      page.drawText("VOID", { x: 170, y: 380, size: 110, font: w.bold, color: rgb(0.85, 0.15, 0.15), opacity: 0.18, rotate: degrees(30) });
    }
    w.ensure(20);
    w.down(8);
    w.text(`Voided on ${d(inv.voidedAt)}: ${inv.voidReason ?? ""}`, M, { size: 8.5, color: rgb(0.7, 0.1, 0.1) });
    w.down(12);
  }
  footer(w, seller);
  return doc.save();
}

// -----------------------------------------------------------------------------
// Receipt
// -----------------------------------------------------------------------------

export async function renderReceiptPdf(p: Awaited<ReturnType<typeof getPaymentForReceipt>>): Promise<Uint8Array> {
  const seller = (p.invoice.sellerSnapshot ?? {}) as Seller;
  const buyer = (p.invoice.buyerSnapshot ?? {}) as Buyer;
  const { doc, w } = await newDoc(`Receipt ${p.receiptNumber}`);
  const right = A4[0] - M;
  w.text("Payment Receipt", M, { size: 18, bold: true, color: BRAND });
  w.text(p.receiptNumber, right, { size: 11, bold: true, align: "right" });
  w.down(16);
  w.text(`Date received: ${d(p.receivedOn)}`, right, { size: 8.5, color: MUTED, align: "right" });
  w.down(22);
  const colW = (A4[0] - 2 * M - 20) / 2;
  const used = Math.max(
    partyBlock(w, M, "FROM", [seller.name, seller.address, seller.state, seller.gstin ? `GSTIN: ${seller.gstin}` : null], colW),
    partyBlock(w, M + colW + 20, "RECEIVED FROM", [buyer.name, buyer.reference ? `Client ref: ${buyer.reference}` : null, buyer.address], colW),
  );
  w.down(used + 10);
  w.rule(INK);
  w.down(16);
  const refunded = p.refunds.reduce((s, r) => s + toPaise(r.amount), 0);
  const rows: [string, string][] = [
    ["Amount received", `INR ${money(p.amount)}`],
    ["In words", amountInWords(toPaise(p.amount))],
    ["Payment method", PAYMENT_METHOD_LABELS[p.method]],
    ...(p.reference ? ([["Reference", p.reference]] as [string, string][]) : []),
    ["Against", `${p.invoice.documentTitle ?? "Invoice"} ${p.invoice.number ?? ""} (total INR ${money(p.invoice.total)})`],
    ["Invoice balance now", `INR ${money(toPaise(p.invoice.total) - (toPaise(p.invoice.amountPaid) - toPaise(p.invoice.amountRefunded)))}`],
    ...(refunded ? ([["Refunded from this payment", `INR ${money(refunded)}`]] as [string, string][]) : []),
    ["Recorded by", p.recordedBy.name],
  ];
  for (const [label, value] of rows) {
    const lines = w.wrap(value, A4[0] - 2 * M - 150);
    w.text(label, M, { size: 9, color: MUTED });
    for (const [i, l] of lines.entries()) {
      w.text(l, M + 150, { size: 9.5, bold: label === "Amount received" });
      if (i < lines.length - 1) w.down(12);
    }
    w.down(16);
  }
  if (p.notes) {
    for (const l of w.wrap(`Note: ${p.notes}`, A4[0] - 2 * M, 8.5)) {
      w.text(l, M, { size: 8.5, color: MUTED });
      w.down(11);
    }
  }
  footer(w, { ...seller, bankDetails: null, upiId: null });
  return doc.save();
}
