/**
 * Redacts sensitive keys from objects before they are written to audit logs or
 * application logs. Matching is case-insensitive on the key name.
 */
const SENSITIVE_KEY =
  /pass(word)?|secret|token|authorization|cookie|otp|passport|aadhaar|pan(number)?$|account(number)?|ifsc|iban|card|cvv|api[-_]?key|hash/i;

const MAX_DEPTH = 5;

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.map((v) => redactSensitive(v, depth + 1));
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redactSensitive(v, depth + 1);
    }
    return out;
  }
  return value;
}
