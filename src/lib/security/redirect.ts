/**
 * Accepts only same-origin relative paths to prevent open redirects
 * (rejects "//evil.com", "/\\evil.com", absolute URLs and control chars).
 */
export function safeRedirectPath(value: unknown, fallback = "/workspaces"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  if (!value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}
