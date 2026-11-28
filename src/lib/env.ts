import "server-only";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  APP_URL: z.url().default("http://localhost:3000"),
  RESEND_API_KEY: z.string().optional().default(""),
  EMAIL_FROM: z.string().default("VisaFlow <no-reply@example.com>"),
  PII_ENCRYPTION_KEY: z.string().optional().default(""),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cached: ServerEnv | undefined;

/**
 * Validated server environment. Evaluated lazily so `next build` does not
 * require runtime secrets; the first request fails fast if misconfigured.
 */
export function env(): ServerEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    // Only field names are reported — never values.
    throw new Error(`Invalid server environment variables: ${fields}`);
  }
  if (parsed.data.NODE_ENV === "production" && !parsed.data.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is required in production");
  }
  if (parsed.data.NODE_ENV === "production" && !/^v\d+:/.test(parsed.data.PII_ENCRYPTION_KEY)) {
    throw new Error("PII_ENCRYPTION_KEY is required in production (format v<N>:<base64 32-byte key>)");
  }
  cached = parsed.data;
  return cached;
}
