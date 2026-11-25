/** True for Prisma unique-constraint violations (P2002), optionally on a given field. */
export function isUniqueViolation(err: unknown, field?: string): boolean {
  if (typeof err !== "object" || err === null || !("code" in err)) return false;
  if ((err as { code: unknown }).code !== "P2002") return false;
  if (!field) return true;
  const meta = (err as { meta?: { target?: unknown; driverAdapterError?: unknown } }).meta;
  const target = meta?.target;
  if (Array.isArray(target)) return target.includes(field);
  if (typeof target === "string") return target.includes(field);
  // Driver adapters may not expose the target; fall back to the message.
  const message = err instanceof Error ? err.message : "";
  return JSON.stringify(meta ?? {}).includes(field) || message.includes(field);
}
