import { redactSensitive } from "@/lib/security/sanitize";

type Level = "debug" | "info" | "warn" | "error";

function serializeError(err: unknown) {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      ...(process.env.NODE_ENV !== "production" ? { stack: err.stack } : {}),
    };
  }
  return { message: String(err) };
}

function write(level: Level, event: string, context?: Record<string, unknown>) {
  const entry = {
    level,
    event,
    time: new Date().toISOString(),
    ...(context ? (redactSensitive(context) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

/**
 * Structured JSON logger. Context is passed through `redactSensitive`, but
 * callers must still avoid logging personal data (emails, passport numbers,
 * bank details) — log ids instead.
 */
export const logger = {
  debug: (event: string, ctx?: Record<string, unknown>) => {
    if (process.env.NODE_ENV === "development") write("debug", event, ctx);
  },
  info: (event: string, ctx?: Record<string, unknown>) => write("info", event, ctx),
  warn: (event: string, ctx?: Record<string, unknown>) => write("warn", event, ctx),
  error: (event: string, err?: unknown, ctx?: Record<string, unknown>) =>
    write("error", event, { ...ctx, ...(err !== undefined ? { error: serializeError(err) } : {}) }),
};
