/**
 * Removes contact details and ID numbers from free text before it is sent to
 * an AI provider. Structured fields are allow-listed separately (see
 * src/server/ai/context.ts); this catches what staff typed into notes.
 */
const PATTERNS: [RegExp, string][] = [
  // Email addresses
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // URLs with query strings can carry tokens or ids
  [/\bhttps?:\/\/\S+/gi, "[link]"],
  // Aadhaar (12 digits, optionally grouped 4-4-4)
  [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, "[id-number]"],
  // PAN (ABCDE1234F)
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[id-number]"],
  // Passport-style numbers: a letter followed by 7 digits (Indian), or 2 letters + 6-7 digits
  [/\b[A-Z]{1,2}\d{6,8}\b/g, "[id-number]"],
];

/** Phone-number candidates: +, digits and separators; checked by `isPhone`. */
const PHONE_CANDIDATE = /\+?\d[\d\s().-]{6,}\d/g;
const DATE_SHAPES = [/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/, /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/];

function isPhone(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, "").length;
  if (digits < 8 || digits > 15) return false;
  const compact = candidate.trim();
  return !DATE_SHAPES.some((re) => re.test(compact));
}

export function redactText(text: string): string {
  let out = text;
  for (const [re, label] of PATTERNS) out = out.replace(re, label);
  return out.replace(PHONE_CANDIDATE, (m) => (isPhone(m) ? "[phone]" : m));
}

/** Redacts and shortens free text (notes, outcomes). */
export function redactSnippet(text: string | null | undefined, max = 600): string {
  if (!text) return "";
  const clean = redactText(text).replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
