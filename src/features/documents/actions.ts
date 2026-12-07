"use server";

import { z } from "zod";
import {
  documentAccessSchema,
  documentReviewSchema,
  documentUpdateSchema,
  documentUploadCompleteSchema,
  documentUploadRequestSchema,
  type DocumentReviewInput,
  type DocumentUpdateInput,
  type DocumentUploadRequestInput,
} from "@/lib/validations/applications";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import {
  cancelDocumentUpload,
  completeDocumentUpload,
  deleteDocument,
  getDocumentAccessUrl,
  requestDocumentUpload,
  reviewDocument,
  updateDocument,
} from "@/server/services/document.service";

const id = z.uuid();

/** Step 1: returns a short-lived signed URL for a direct upload to private storage. */
export async function requestDocumentUploadAction(agencySlug: string, input: DocumentUploadRequestInput) {
  return runTenantAction(agencySlug, "document.upload_request_failed", (ctx) => requestDocumentUpload(ctx, parseInput(documentUploadRequestSchema, input)));
}

/** Step 3: verifies the stored file (size + real type) and makes it the current version. */
export async function completeDocumentUploadAction(agencySlug: string, input: { versionId: string; checklistItemId?: string | null }) {
  return runTenantAction(agencySlug, "document.upload_complete_failed", (ctx, meta) => completeDocumentUpload(ctx, parseInput(documentUploadCompleteSchema, input), meta), {
    message: "Document uploaded",
  });
}

export async function cancelDocumentUploadAction(agencySlug: string, versionId: string) {
  return runTenantAction(agencySlug, "document.upload_cancel_failed", (ctx) => cancelDocumentUpload(ctx, parseInput(id, versionId)));
}

/** A 60-second signed URL for viewing/downloading (audited). Never cached or stored. */
export async function getDocumentUrlAction(agencySlug: string, input: { documentId: string; versionNumber?: number | null; disposition?: "inline" | "attachment" }) {
  return runTenantAction(agencySlug, "document.access_failed", (ctx, meta) => getDocumentAccessUrl(ctx, parseInput(documentAccessSchema, input), meta));
}

export async function reviewDocumentAction(agencySlug: string, input: DocumentReviewInput) {
  return runTenantAction(agencySlug, "document.review_failed", (ctx, meta) => reviewDocument(ctx, parseInput(documentReviewSchema, input), meta));
}

export async function updateDocumentAction(agencySlug: string, input: DocumentUpdateInput) {
  return runTenantAction(agencySlug, "document.update_failed", (ctx, meta) => updateDocument(ctx, parseInput(documentUpdateSchema, input), meta));
}

export async function deleteDocumentAction(agencySlug: string, documentId: string) {
  return runTenantAction(agencySlug, "document.delete_failed", (ctx, meta) => deleteDocument(ctx, parseInput(id, documentId), meta));
}
