import "dotenv/config";

// Point the app's Prisma client at the disposable test database.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret-0000";
process.env.APP_URL = "http://localhost:3000";
process.env.RESEND_API_KEY = "";
