/**
 * Money in VisaFlow: stored as Decimal(12,2) in PostgreSQL, CALCULATED as
 * integer paise. Never use floating point for amounts. BigInt is used for
 * intermediate products so large quantities × prices can't overflow.
 */

export type Paise = number;

const MONEY_RE = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** Parses a Decimal / string / number with at most 2 decimals into integer paise. */
export function toPaise(value: { toString(): string } | string | number): Paise {
  const raw = typeof value === "number" ? value.toFixed(2) : value.toString().trim();
  const m = MONEY_RE.exec(raw);
  if (!m) throw new Error(`Invalid money amount: ${raw}`);
  const paise = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) throw new Error("Amount out of range");
  return m[1] ? -paise : paise;
}

/** "1234.50" — the exact string to store in a Decimal(12,2) column. */
export function fromPaise(paise: Paise): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Quantity / rate with 2 decimals as an integer count of hundredths (18.5 → 1850). */
export function toHundredths(value: { toString(): string } | string | number): number {
  return toPaise(value);
}

/** Round-half-up division of non-negative integers (BigInt-safe). */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) throw new Error("divRoundHalfUp expects non-negative values");
  const q = numerator / denominator;
  const r = numerator % denominator;
  return r * 2n >= denominator ? q + 1n : q;
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹1,23,456.50 (Indian digit grouping). */
export function formatInr(paise: Paise): string {
  return inr.format(paise / 100);
}

/** 1,23,456.50 without the symbol (PDFs use standard fonts without "₹"). */
export function formatAmount(paise: Paise): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100).toString();
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${sign}${rest ? `${rest},` : ""}${last3}.${String(abs % 100).padStart(2, "0")}`;
}
