import type { GstType, TaxMode } from "@/generated/prisma/enums";
import { divRoundHalfUp, toHundredths, toPaise, type Paise } from "./money";

/*
 * GST calculation. This implements the arithmetic the agency configures; it
 * does NOT decide tax treatment. The agency's tax mode, document title, SAC
 * codes and rates are explicit settings that its accountant must review.
 */

/** Indian financial year (1 April – 31 March) of a date, in IST: "2026-27". */
export function fiscalYearOf(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 3_600_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** "INV/26-27/0001" — at most 16 characters for prefixes of up to 4 characters. */
export function formatDocumentNumber(prefix: string, fiscalYear: string, seq: number): string {
  const short = `${fiscalYear.slice(2, 4)}-${fiscalYear.slice(5, 7)}`;
  return `${prefix}/${short}/${String(seq).padStart(4, "0")}`;
}

/**
 * How GST applies to an invoice:
 * - agency not registered → NONE (no GST charged)
 * - place of supply in the agency's state → CGST + SGST (INTRA_STATE)
 * - otherwise → IGST (INTER_STATE)
 * The place of supply defaults to the client's address state when known,
 * else the agency's own state; it is shown and editable on the draft.
 */
export function gstTypeFor(input: { taxMode: TaxMode; agencyState: string; placeOfSupply: string }): GstType {
  if (input.taxMode === "NOT_REGISTERED") return "NONE";
  return input.placeOfSupply.trim().toLowerCase() === input.agencyState.trim().toLowerCase() ? "INTRA_STATE" : "INTER_STATE";
}

export type LineInput = { quantity: string | number; unitPrice: string | number; gstRate: string | number };

export type LineAmounts = {
  taxable: Paise;
  /** Rates in hundredths of a percent (1800 = 18.00%). */
  gstRateBp: number;
  cgstRateBp: number;
  sgstRateBp: number;
  igstRateBp: number;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  tax: Paise;
  total: Paise;
};

/**
 * One line, in integer paise. Each tax component is rounded half-up to the
 * paisa separately (CGST and SGST are therefore always equal).
 */
export function computeLine(line: LineInput, gstType: GstType): LineAmounts {
  const price = BigInt(toPaise(line.unitPrice));
  const qty = BigInt(toHundredths(line.quantity));
  if (price < 0n || qty <= 0n) throw new Error("Quantity must be positive and price non-negative");
  const taxable = divRoundHalfUp(price * qty, 100n);
  const rateBp = gstType === "NONE" ? 0 : toHundredths(line.gstRate);
  if (rateBp < 0 || rateBp > 10_000) throw new Error("GST rate must be between 0 and 100");
  let cgst = 0n;
  let sgst = 0n;
  let igst = 0n;
  if (gstType === "INTRA_STATE") {
    cgst = divRoundHalfUp(taxable * BigInt(rateBp), 20_000n);
    sgst = cgst;
  } else if (gstType === "INTER_STATE") {
    igst = divRoundHalfUp(taxable * BigInt(rateBp), 10_000n);
  }
  const tax = cgst + sgst + igst;
  return {
    taxable: Number(taxable),
    gstRateBp: rateBp,
    cgstRateBp: gstType === "INTRA_STATE" ? rateBp / 2 : 0,
    sgstRateBp: gstType === "INTRA_STATE" ? rateBp / 2 : 0,
    igstRateBp: gstType === "INTER_STATE" ? rateBp : 0,
    cgst: Number(cgst),
    sgst: Number(sgst),
    igst: Number(igst),
    tax: Number(tax),
    total: Number(taxable + tax),
  };
}

export type InvoiceTotals = { subtotal: Paise; cgst: Paise; sgst: Paise; igst: Paise; tax: Paise; total: Paise };

export function computeInvoice(lines: readonly LineInput[], gstType: GstType): { lines: LineAmounts[]; totals: InvoiceTotals } {
  const computed = lines.map((l) => computeLine(l, gstType));
  const totals = computed.reduce<InvoiceTotals>(
    (t, l) => ({ subtotal: t.subtotal + l.taxable, cgst: t.cgst + l.cgst, sgst: t.sgst + l.sgst, igst: t.igst + l.igst, tax: t.tax + l.tax, total: t.total + l.total }),
    { subtotal: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, total: 0 },
  );
  return { lines: computed, totals };
}

/** Rate in hundredths of a percent → "18.00" for Decimal(5,2) storage. */
export function rateToDecimal(bp: number): string {
  return `${Math.floor(bp / 100)}.${String(Math.round(bp % 100)).padStart(2, "0")}`;
}

// -----------------------------------------------------------------------------
// Instalments
// -----------------------------------------------------------------------------

export type InstalmentAllocation = { paid: Paise; status: "PENDING" | "PARTIALLY_PAID" | "PAID" };

/**
 * Applies the invoice's NET payments (paid − refunded) to its instalments in
 * schedule order. Deterministic, so recomputing after any payment or refund
 * always yields the same schedule state.
 */
export function allocateToInstalments(netPaid: Paise, amounts: readonly Paise[]): InstalmentAllocation[] {
  let remaining = Math.max(0, netPaid);
  return amounts.map((amount) => {
    const paid = Math.min(amount, remaining);
    remaining -= paid;
    return { paid, status: paid === 0 ? "PENDING" : paid === amount ? "PAID" : "PARTIALLY_PAID" };
  });
}
