import "server-only";
import { logger } from "@/lib/logger";
import { withSystem } from "@/server/db/scoped";
import { storage } from "@/server/storage";

/*
 * CROSS-TENANT maintenance (RLS system mode). Reviewed and allow-listed in
 * tests/integration/security-review.test.ts. Never import this from Server
 * Actions, pages or route handlers — it is run by scripts/purge-abandoned-uploads.ts
 * (and by a scheduled job once background jobs arrive in Phase 6).
 */

/**
 * Removes uploads that were requested but never completed (older than
 * `olderThanMs`), across all agencies. Run from a script today; a scheduled
 * job arrives with background jobs in Phase 6.
 */
export async function purgeAbandonedUploads(olderThanMs = 24 * 60 * 60 * 1000): Promise<{ removed: number; failed: number }> {
  const cutoff = new Date(Date.now() - olderThanMs);
  const stale = await withSystem((tx) =>
    tx.documentVersion.findMany({ where: { state: "PENDING", createdAt: { lt: cutoff } }, select: { id: true, storageKey: true, documentId: true }, take: 1000 }),
  );
  let removed = 0;
  let failed = 0;
  for (const v of stale) {
    try {
      await storage().remove(v.storageKey);
      await withSystem(async (tx) => {
        await tx.documentVersion.deleteMany({ where: { id: v.id, state: "PENDING" } });
        await tx.document.deleteMany({ where: { id: v.documentId, currentVersion: 0, versions: { none: {} } } });
      });
      removed += 1;
    } catch (err) {
      failed += 1;
      logger.error("document.purge_failed", err, { versionId: v.id });
    }
  }
  return { removed, failed };
}
