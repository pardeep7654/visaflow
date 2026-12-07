import "dotenv/config";

// Point the app's Prisma client at the disposable test database.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-0000";
process.env.APP_URL = "http://localhost:3000";
process.env.RESEND_API_KEY = "";
// Deterministic test-only key (never used outside the test database).
process.env.PII_ENCRYPTION_KEY ??= "v1:" + Buffer.alloc(32, 7).toString("base64");
// Phase 4: document storage via the local driver, OUTSIDE the project folder.
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_DIR ??= (await import("node:path")).join((await import("node:os")).tmpdir(), "visaflow-storage-test");
