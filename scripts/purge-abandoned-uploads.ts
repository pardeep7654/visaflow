/**
 * Removes document uploads that were started but never completed (older than
 * 24 hours by default), from storage and the database, across all agencies.
 *
 * Usage:
 *   npm run storage:purge-abandoned
 *   npm run storage:purge-abandoned -- --hours=48
 *
 * Completed documents and their versions are never touched (they are also
 * protected by a database trigger). Run daily until scheduled jobs arrive in
 * Phase 6. Uses the same STORAGE_DRIVER / S3_* settings as the app.
 */
import "dotenv/config";
import { purgeAbandonedUploads } from "@/server/services/document-maintenance.service";

const hoursArg = process.argv.find((a) => a.startsWith("--hours="));
const hours = hoursArg ? Number(hoursArg.split("=")[1]) : 24;
if (!Number.isFinite(hours) || hours < 1) {
  console.error("--hours must be a number ≥ 1");
  process.exit(2);
}

void purgeAbandonedUploads(hours * 60 * 60 * 1000).then(
  ({ removed, failed }) => {
    console.log(`Abandoned uploads older than ${hours}h — removed: ${removed}, failed: ${failed}`);
    process.exit(failed ? 1 : 0);
  },
  (err: unknown) => {
    console.error("Purge failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
