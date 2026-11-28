/**
 * Timestamp for the CURRENT REQUEST, for use in Server Components (which
 * render once per request, so this is stable within that render).
 *
 * Client Components must NOT read the clock during render — that differs
 * between the server render and hydration. Pass `requestNow()` down from the
 * server as a prop instead.
 */
export function requestNow(): number {
  return Date.now();
}
