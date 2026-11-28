import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/min";

export type NormalizedPhone = {
  /** E.164, e.g. +919814012345 */
  e164: string;
  /** ISO 3166-1 alpha-2 country the number belongs to. */
  country: string | null;
  /** Human-friendly international format, e.g. +91 98140 12345 */
  international: string;
};

/**
 * Normalises a phone number to E.164.
 *
 * - Numbers written with a country code ("+44 20 7946 0958", "0044 …") are
 *   parsed as such, regardless of `defaultCountry`.
 * - National-format numbers ("098140 12345") are interpreted using
 *   `defaultCountry` (the record's phone country — never silently assumed).
 * - Returns null for anything that is not a VALID number for its country, so
 *   invalid input is never used for duplicate matching.
 */
export function normalizePhone(raw: string | null | undefined, defaultCountry = "IN"): NormalizedPhone | null {
  if (!raw) return null;
  const input = raw.trim().replace(/^00(?=[1-9])/, "+");
  if (!input) return null;
  const parsed = parsePhoneNumberFromString(input, defaultCountry.toUpperCase() as CountryCode);
  if (!parsed || !parsed.isValid()) return null;
  return { e164: parsed.number, country: parsed.country ?? null, international: parsed.formatInternational() };
}

/** Lower-cased, trimmed email, or null when empty. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  const v = raw?.trim().toLowerCase();
  return v ? v : null;
}

/** Countries offered for national-format phone numbers (others: type +code). */
export const PHONE_COUNTRIES = [
  { code: "IN", label: "India (+91)" },
  { code: "CA", label: "Canada (+1)" },
  { code: "US", label: "United States (+1)" },
  { code: "GB", label: "United Kingdom (+44)" },
  { code: "AU", label: "Australia (+61)" },
  { code: "NZ", label: "New Zealand (+64)" },
  { code: "AE", label: "UAE (+971)" },
  { code: "DE", label: "Germany (+49)" },
  { code: "IE", label: "Ireland (+353)" },
  { code: "SG", label: "Singapore (+65)" },
] as const;
