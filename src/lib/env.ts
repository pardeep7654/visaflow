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
  // Document storage (Phase 4). "local" is for development and tests only.
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  /** Local driver: folder for files (default: <OS temp>/visaflow-storage). Keep it OUTSIDE the project. */
  STORAGE_LOCAL_DIR: z.string().optional().default(""),
  S3_BUCKET: z.string().optional().default(""),
  /** AWS region, or "auto" for Cloudflare R2. */
  S3_REGION: z.string().optional().default(""),
  /** Custom endpoint for S3-compatible services (e.g. R2); empty for AWS. */
  S3_ENDPOINT: z.string().optional().default(""),
  S3_ACCESS_KEY_ID: z.string().optional().default(""),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(""),
  S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).optional().default("false"),
  // Notifications (Phase 6)
  /** Bearer secret for GET/POST /api/cron/notifications (serverless schedulers). */
  CRON_SECRET: z.string().optional().default(""),
  /** Meta Graph API host and version for the WhatsApp Cloud API. */
  WHATSAPP_API_BASE_URL: z.url().default("https://graph.facebook.com"),
  WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v21.0"),
  /** Platform kill-switch: real WhatsApp sends happen ONLY when "true". */
  WHATSAPP_SEND_ENABLED: z.enum(["true", "false"]).optional().default("false"),

  // AI assistant (Phase 7). Anthropic Claude; AI stays unavailable without a key.
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  /** Claude model for all AI features. */
  AI_MODEL: z.string().regex(/^[a-z0-9.-]{3,100}$/).default("claude-opus-5-5"),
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
  if (parsed.data.NODE_ENV === "production" && parsed.data.STORAGE_DRIVER !== "s3") {
    throw new Error("STORAGE_DRIVER=s3 is required in production (the local driver is for development only)");
  }
  if (parsed.data.STORAGE_DRIVER === "s3") {
    const missing = (["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const).filter((k) => !parsed.data[k]);
    if (missing.length) throw new Error(`Missing storage settings: ${missing.join(", ")}`);
  }
  cached = parsed.data;
  return cached;
}
