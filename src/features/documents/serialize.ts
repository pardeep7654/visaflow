import type { DocumentRow } from "@/server/services/document.service";
import type { DocumentItem } from "./components/document-list";

/** Server → client shape for DocumentList (dates as ISO strings, no storage keys). */
export function toDocumentItem(d: DocumentRow): DocumentItem {
  return {
    id: d.id,
    type: d.type,
    title: d.title,
    status: d.status,
    currentVersion: d.currentVersion,
    expiryDate: d.expiryDate?.toISOString() ?? null,
    rejectionReason: d.rejectionReason,
    reviewedBy: d.reviewedBy?.name ?? null,
    reviewedAt: d.reviewedAt?.toISOString() ?? null,
    student: d.student,
    application: d.application,
    versions: d.versions.map((v) => ({
      versionNumber: v.versionNumber ?? 0,
      mimeType: v.mimeType,
      sizeBytes: v.sizeBytes,
      originalFileName: v.originalFileName,
      completedAt: v.completedAt?.toISOString() ?? "",
      uploadedBy: v.uploadedBy.name,
    })),
  };
}
