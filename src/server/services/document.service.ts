import "server-only";
import { enqueueAutomation } from "@/server/automation/enqueue";
import { notifyMembers } from "@/server/notifications/notify";
import { randomUUID } from "node:crypto";
import {
  DOCUMENT_FILE_TYPES,
  DOCUMENT_TYPE_LABELS,
  DOWNLOAD_URL_TTL_SECONDS,
  MAX_DOCUMENT_BYTES,
  PENDING_UPLOAD_RESERVATION_MS,
  UPLOAD_URL_TTL_SECONDS,
  type DocumentMime,
} from "@/lib/applications/constants";
import { AppError, ForbiddenError } from "@/lib/errors";
import { PAGE_SIZE } from "@/lib/leads/constants";
import { logger } from "@/lib/logger";
import { fileExtension, sanitizeFileName, SNIFF_BYTES, sniffDocument } from "@/lib/security/file-type";
import type { RequestMeta } from "@/lib/security/request-meta";
import { applicationScopeWhere, can, canSeeDocumentType, documentScopeWhere, requirePermission, studentScopeWhere } from "@/lib/tenant-guards";
import type { DocumentFilters } from "@/lib/validations/applications";
import { withTenant, type Tx } from "@/server/db/scoped";
import { recordActivity } from "@/server/services/activity.service";
import { recordAudit } from "@/server/services/audit.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import { documentStorageKey, storage } from "@/server/storage";
import type { DocumentType } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

const notFound = () => new AppError("Document not found.", "NOT_FOUND");
const BYTES_PER_MB = 1024 * 1024;

const toDate = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`) : null);

/** Loads a visible document (scope + passport rule). */
export async function loadScopedDocument(tx: Tx, ctx: TenantContext, documentId: string) {
  const doc = await tx.document.findFirst({ where: { AND: [documentScopeWhere(ctx) as Prisma.DocumentWhereInput, { id: documentId }] } });
  if (!doc) throw notFound();
  return doc;
}

/**
 * The student (and optional application) a member may UPLOAD to: the student
 * must be visible, or the application must be visible (an application assignee
 * can upload for that application). Passport scans can be uploaded without
 * `students:pii` — they just can't be viewed afterwards.
 */
async function loadUploadTarget(tx: Tx, ctx: TenantContext, studentId: string, applicationId: string | null) {
  if (applicationId) {
    const app = can(ctx, "applications:read")
      ? await tx.application.findFirst({ where: { AND: [applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput, { id: applicationId, studentId }] } })
      : null;
    if (!app) throw new AppError("Application not found.", "NOT_FOUND");
    if (app.status === "CLOSED") throw new AppError("Closed applications can't be changed.", "READ_ONLY");
    return { studentId, applicationId: app.id };
  }
  const student = can(ctx, "students:read") ? await tx.student.findFirst({ where: { id: studentId, ...studentScopeWhere(ctx) } }) : null;
  if (!student) throw new AppError("Student not found.", "NOT_FOUND");
  return { studentId: student.id, applicationId: null };
}

/** Bytes counted against the plan: completed versions + recent pending reservations. */
async function storageUsedBytes(tx: Tx, agencyId: string): Promise<number> {
  const cutoff = new Date(Date.now() - PENDING_UPLOAD_RESERVATION_MS);
  const agg = await tx.documentVersion.aggregate({
    where: { agencyId, OR: [{ state: "AVAILABLE" }, { state: "PENDING", createdAt: { gt: cutoff } }] },
    _sum: { sizeBytes: true },
  });
  return agg._sum.sizeBytes ?? 0;
}

/** Locks the subscription row (same lock as other plan limits) and checks storage. */
async function assertStorageCapacity(tx: Tx, agencyId: string, extraBytes: number) {
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "agencyId" = ${agencyId}::uuid FOR UPDATE`;
  const sub = await tx.subscription.findUnique({ where: { agencyId }, select: { plan: { select: { name: true, maxStorageMb: true } } } });
  if (!sub) throw new AppError("This agency has no subscription. Please contact support.", "NO_SUBSCRIPTION");
  const limit = sub.plan.maxStorageMb * BYTES_PER_MB;
  const used = await storageUsedBytes(tx, agencyId);
  if (used + extraBytes > limit) {
    const gb = (sub.plan.maxStorageMb / 1024).toFixed(sub.plan.maxStorageMb % 1024 ? 1 : 0);
    throw new AppError(`Your ${sub.plan.name} plan includes ${gb} GB of document storage and it is full. Remove old documents or upgrade your plan.`, "STORAGE_LIMIT");
  }
}

export async function getStorageUsage(ctx: TenantContext) {
  return withTenant(ctx.agencyId, async (tx) => {
    const sub = await tx.subscription.findUnique({ where: { agencyId: ctx.agencyId }, select: { plan: { select: { maxStorageMb: true } } } });
    const used = await storageUsedBytes(tx, ctx.agencyId);
    return { usedBytes: used, limitBytes: (sub?.plan.maxStorageMb ?? 0) * BYTES_PER_MB };
  });
}

// -----------------------------------------------------------------------------
// Upload: 1) request a signed URL  2) browser uploads directly  3) complete
// -----------------------------------------------------------------------------

export async function requestDocumentUpload(
  ctx: TenantContext,
  input: {
    studentId: string;
    documentId: string | null;
    type: DocumentType | null;
    title: string | null;
    applicationId: string | null;
    expiryDate: string | null;
    fileName: string;
    contentType: DocumentMime;
    sizeBytes: number;
  },
) {
  requirePermission(ctx, "documents:upload");
  const fileName = sanitizeFileName(input.fileName);
  const ext = fileExtension(fileName);
  if (!(DOCUMENT_FILE_TYPES[input.contentType].extensions as readonly string[]).includes(ext)) {
    throw new AppError("The file extension doesn't match its type. Upload a PDF, JPG, PNG, WebP or Word (.docx) file.", "INVALID_FILE_TYPE");
  }
  if (input.sizeBytes > MAX_DOCUMENT_BYTES) throw new AppError("Files must be 10 MB or smaller.", "FILE_TOO_LARGE");

  const prepared = await withTenant(ctx.agencyId, async (tx) => {
    let documentId: string;
    let studentId: string;
    if (input.documentId) {
      // New version of an existing document: it must be visible to the uploader.
      const existing = await tx.document.findFirst({ where: { id: input.documentId, agencyId: ctx.agencyId, deletedAt: null } });
      if (!existing || existing.studentId !== input.studentId) throw notFound();
      const target = await loadUploadTarget(tx, ctx, existing.studentId, existing.applicationId);
      if (existing.currentVersion > 0 && !canSeeDocumentType(ctx, existing.type)) throw notFound();
      documentId = existing.id;
      studentId = target.studentId;
    } else {
      const target = await loadUploadTarget(tx, ctx, input.studentId, input.applicationId);
      const type = input.type!;
      const created = await tx.document.create({
        data: {
          agencyId: ctx.agencyId,
          studentId: target.studentId,
          applicationId: target.applicationId,
          type,
          title: input.title ?? DOCUMENT_TYPE_LABELS[type],
          expiryDate: toDate(input.expiryDate),
          uploadedByUserId: ctx.userId,
        },
        select: { id: true },
      });
      documentId = created.id;
      studentId = target.studentId;
    }
    await assertStorageCapacity(tx, ctx.agencyId, input.sizeBytes);
    const versionId = randomUUID();
    const storageKey = documentStorageKey({ agencyId: ctx.agencyId, studentId, documentId, versionId });
    await tx.documentVersion.create({
      data: { id: versionId, agencyId: ctx.agencyId, documentId, storageKey, mimeType: input.contentType, sizeBytes: input.sizeBytes, originalFileName: fileName, uploadedByUserId: ctx.userId },
    });
    return { documentId, versionId, storageKey };
  });

  const upload = await storage().createUploadUrl(prepared.storageKey, { contentType: input.contentType, contentLength: input.sizeBytes, expiresInSeconds: UPLOAD_URL_TTL_SECONDS });
  return { documentId: prepared.documentId, versionId: prepared.versionId, upload };
}

/** Removes a failed/rejected pending upload (and its never-completed document). */
async function discardPendingUpload(ctx: TenantContext, versionId: string) {
  await withTenant(ctx.agencyId, async (tx) => {
    const version = await tx.documentVersion.findFirst({ where: { id: versionId, agencyId: ctx.agencyId, state: "PENDING" } });
    if (!version) return;
    await tx.documentVersion.delete({ where: { id: version.id } });
    await tx.document.deleteMany({ where: { id: version.documentId, agencyId: ctx.agencyId, currentVersion: 0, versions: { none: {} } } });
  });
}

export async function completeDocumentUpload(ctx: TenantContext, input: { versionId: string; checklistItemId: string | null }, meta: RequestMeta) {
  requirePermission(ctx, "documents:upload");

  // 1. The pending version must exist and belong to this uploader.
  const pending = await withTenant(ctx.agencyId, (tx) =>
    tx.documentVersion.findFirst({ where: { id: input.versionId, agencyId: ctx.agencyId, state: "PENDING", uploadedByUserId: ctx.userId } }),
  );
  if (!pending) throw new AppError("Upload not found or already completed.", "NOT_FOUND");

  // 2. Verify the stored object OUTSIDE the transaction (network calls).
  const store = storage();
  const stat = await store.stat(pending.storageKey);
  if (!stat) throw new AppError("The file didn't finish uploading. Please try again.", "UPLOAD_MISSING");
  const reject = async (message: string, code: string): Promise<never> => {
    await store.remove(pending.storageKey).catch((err) => logger.error("document.discard_failed", err));
    await discardPendingUpload(ctx, pending.id);
    throw new AppError(message, code);
  };
  if (stat.size !== pending.sizeBytes || stat.size > MAX_DOCUMENT_BYTES) await reject("The uploaded file doesn't match what was declared. Please try again.", "UPLOAD_MISMATCH");
  const detected = sniffDocument(await store.readHead(pending.storageKey, SNIFF_BYTES));
  if (detected !== pending.mimeType) {
    await reject("This file's contents don't match an accepted type. Upload a PDF, JPG, PNG, WebP or Word (.docx) file.", "INVALID_FILE_TYPE");
  }

  // 3. Make it the document's current version (row lock on the document).
  return withTenant(ctx.agencyId, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${pending.documentId}::uuid FOR UPDATE`;
    const doc = await tx.document.findFirst({ where: { id: pending.documentId, agencyId: ctx.agencyId, deletedAt: null } });
    if (!doc) throw notFound();
    await loadUploadTarget(tx, ctx, doc.studentId, doc.applicationId);
    const versionNumber = doc.currentVersion + 1;
    const now = new Date();
    const { count } = await tx.documentVersion.updateMany({ where: { id: pending.id, state: "PENDING" }, data: { state: "AVAILABLE", versionNumber, completedAt: now } });
    if (count !== 1) throw new AppError("Upload not found or already completed.", "NOT_FOUND");
    // A new version always needs a fresh review.
    await tx.document.update({
      where: { id: doc.id },
      data: { currentVersion: versionNumber, status: "UPLOADED", reviewedAt: null, reviewedByUserId: null, rejectionReason: null },
    });

    if (input.checklistItemId) {
      const item = await tx.applicationChecklistItem.findFirst({ where: { id: input.checklistItemId, agencyId: ctx.agencyId, studentId: doc.studentId } });
      if (!item) throw new AppError("Checklist item not found.", "NOT_FOUND");
      const app = await tx.application.findFirst({ where: { AND: [applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput, { id: item.applicationId }] } });
      if (!app || app.status === "CLOSED") throw new AppError("Checklist item not found.", "NOT_FOUND");
      await tx.applicationChecklistItem.update({ where: { id: item.id }, data: { documentId: doc.id } });
    }

    // No file names or contents in logs: type, version and size only.
    const data = { documentId: doc.id, type: doc.type, version: versionNumber, sizeBytes: pending.sizeBytes };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: doc.studentId, applicationId: doc.applicationId, type: "DOCUMENT_UPLOADED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "document.uploaded", entityType: "Document", entityId: doc.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
    return { documentId: doc.id, versionNumber };
  });
}

/** Cancels an upload the browser could not finish. */
export async function cancelDocumentUpload(ctx: TenantContext, versionId: string) {
  requirePermission(ctx, "documents:upload");
  const pending = await withTenant(ctx.agencyId, (tx) =>
    tx.documentVersion.findFirst({ where: { id: versionId, agencyId: ctx.agencyId, state: "PENDING", uploadedByUserId: ctx.userId } }),
  );
  if (!pending) return;
  await storage().remove(pending.storageKey).catch((err) => logger.error("document.discard_failed", err));
  await discardPendingUpload(ctx, pending.id);
}

// -----------------------------------------------------------------------------
// Access: short-lived signed URLs only; every access is audited.
// -----------------------------------------------------------------------------

export async function getDocumentAccessUrl(ctx: TenantContext, input: { documentId: string; versionNumber: number | null; disposition: "inline" | "attachment" }, meta: RequestMeta) {
  const { version, doc } = await withTenant(ctx.agencyId, async (tx) => {
    const doc = await loadScopedDocument(tx, ctx, input.documentId);
    const version = await tx.documentVersion.findFirst({
      where: { agencyId: ctx.agencyId, documentId: doc.id, state: "AVAILABLE", versionNumber: input.versionNumber ?? doc.currentVersion },
    });
    if (!version) throw notFound();
    await recordAudit(
      { action: "document.accessed", entityType: "Document", entityId: doc.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { version: version.versionNumber, disposition: input.disposition }, ...meta },
      tx,
    );
    return { version, doc };
  });
  const mime = version.mimeType as DocumentMime;
  // Word files are never shown inline.
  const disposition = DOCUMENT_FILE_TYPES[mime]?.preview ? input.disposition : "attachment";
  const url = await storage().createDownloadUrl(version.storageKey, {
    contentType: mime,
    disposition,
    fileName: version.originalFileName,
    expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
  });
  return { url, mimeType: mime, disposition, fileName: version.originalFileName, type: doc.type };
}

// -----------------------------------------------------------------------------
// Review, edit, delete
// -----------------------------------------------------------------------------

export async function reviewDocument(
  ctx: TenantContext,
  input: { documentId: string; expectedVersion: number; decision: "VERIFIED" } | { documentId: string; expectedVersion: number; decision: "REJECTED"; reason: string },
  meta: RequestMeta,
) {
  requirePermission(ctx, "documents:verify");
  await withTenant(ctx.agencyId, async (tx) => {
    const doc = await loadScopedDocument(tx, ctx, input.documentId);
    // You review the version you looked at; a newer upload must be reviewed afresh.
    if (doc.currentVersion !== input.expectedVersion) throw new AppError("A newer version was uploaded. Refresh and review it.", "CONFLICT");
    const rejectionReason = input.decision === "REJECTED" ? input.reason : null;
    const { count } = await tx.document.updateMany({
      where: { id: doc.id, currentVersion: input.expectedVersion, deletedAt: null },
      data: { status: input.decision, reviewedAt: new Date(), reviewedByUserId: ctx.userId, rejectionReason },
    });
    if (count !== 1) throw new AppError("A newer version was uploaded. Refresh and review it.", "CONFLICT");
    const data = { documentId: doc.id, type: doc.type, version: doc.currentVersion, ...(rejectionReason ? { reason: rejectionReason } : {}) };
    const verified = input.decision === "VERIFIED";
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: doc.studentId, applicationId: doc.applicationId, type: verified ? "DOCUMENT_VERIFIED" : "DOCUMENT_REJECTED", actorUserId: ctx.userId, data });
    await recordAudit({ action: verified ? "document.verified" : "document.rejected", entityType: "Document", entityId: doc.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
    if (!verified) {
      const student = await tx.student.findUniqueOrThrow({ where: { id: doc.studentId }, select: { fullName: true, assignedMembershipId: true, branchId: true } });
      const uploader = await tx.membership.findFirst({ where: { agencyId: ctx.agencyId, userId: doc.uploadedByUserId }, select: { id: true } });
      await notifyMembers(tx, {
        agencyId: ctx.agencyId,
        type: "document.rejected",
        membershipIds: [student.assignedMembershipId, uploader?.id],
        excludeMembershipId: ctx.membershipId,
        payload: { documentId: doc.id, title: doc.title, studentId: doc.studentId, studentName: student.fullName, reason: rejectionReason },
        dedupeKey: `doc-rejected:${doc.id}:${doc.currentVersion}`,
      });
      await enqueueAutomation(tx, {
        agencyId: ctx.agencyId,
        trigger: "DOCUMENT_REJECTED",
        eventKey: `doc-rejected:${doc.id}:${doc.currentVersion}`,
        studentId: doc.studentId,
        applicationId: doc.applicationId,
        facts: { branchId: student.branchId },
      });
    }
  });
}

export async function updateDocument(ctx: TenantContext, input: { documentId: string; title: string; type: DocumentType; expiryDate: string | null }, meta: RequestMeta) {
  requirePermission(ctx, "documents:upload");
  await withTenant(ctx.agencyId, async (tx) => {
    const doc = await loadScopedDocument(tx, ctx, input.documentId);
    if (!canSeeDocumentType(ctx, input.type)) throw new ForbiddenError("You can't file documents as passports without passport access.");
    const expiryDate = toDate(input.expiryDate);
    const changed = [
      doc.title !== input.title && "title",
      doc.type !== input.type && "type",
      (doc.expiryDate?.toISOString() ?? null) !== (expiryDate?.toISOString() ?? null) && "expiryDate",
    ].filter(Boolean) as string[];
    if (!changed.length) return;
    await tx.document.update({ where: { id: doc.id }, data: { title: input.title, type: input.type, expiryDate } });
    const data = { documentId: doc.id, fields: changed };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: doc.studentId, applicationId: doc.applicationId, type: "DOCUMENT_UPDATED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "document.updated", entityType: "Document", entityId: doc.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

/**
 * Soft delete: the document disappears from lists and checklists, but its
 * versions are kept (audit trail and recovery). Stored files still count
 * towards the storage quota until purged.
 */
export async function deleteDocument(ctx: TenantContext, documentId: string, meta: RequestMeta) {
  requirePermission(ctx, "documents:delete");
  await withTenant(ctx.agencyId, async (tx) => {
    const doc = await loadScopedDocument(tx, ctx, documentId);
    await tx.document.update({ where: { id: doc.id }, data: { deletedAt: new Date(), deletedByUserId: ctx.userId } });
    await tx.applicationChecklistItem.updateMany({ where: { agencyId: ctx.agencyId, documentId: doc.id }, data: { documentId: null } });
    const data = { documentId: doc.id, type: doc.type };
    await recordActivity(tx, { agencyId: ctx.agencyId, studentId: doc.studentId, applicationId: doc.applicationId, type: "DOCUMENT_DELETED", actorUserId: ctx.userId, data });
    await recordAudit({ action: "document.deleted", entityType: "Document", entityId: doc.id, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: data, ...meta }, tx);
  });
}

// -----------------------------------------------------------------------------
// Lists
// -----------------------------------------------------------------------------

const docListSelect = {
  id: true,
  type: true,
  title: true,
  status: true,
  currentVersion: true,
  expiryDate: true,
  rejectionReason: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
  applicationId: true,
  student: { select: { id: true, fullName: true, referenceNo: true } },
  application: { select: { id: true, referenceNo: true } },
  reviewedBy: { select: { name: true } },
  versions: {
    where: { state: "AVAILABLE" },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true, mimeType: true, sizeBytes: true, originalFileName: true, completedAt: true, uploadedBy: { select: { name: true } } },
  },
} satisfies Prisma.DocumentSelect;

export type DocumentRow = Prisma.DocumentGetPayload<{ select: typeof docListSelect }>;

/** Documents on a student's file (optionally one application's). */
export async function listStudentDocuments(ctx: TenantContext, studentId: string, opts: { applicationId?: string } = {}) {
  if (!can(ctx, "documents:read")) return [];
  return withTenant(ctx.agencyId, (tx) =>
    tx.document.findMany({
      where: { AND: [documentScopeWhere(ctx) as Prisma.DocumentWhereInput, { studentId, ...(opts.applicationId ? { applicationId: opts.applicationId } : {}) }] },
      orderBy: [{ type: "asc" }, { createdAt: "desc" }],
      select: docListSelect,
    }),
  );
}

/** Start of today (UTC date) and the date `days` ahead, for DATE comparisons. */
function dateWindow(now: Date, days: number) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { start, end: new Date(start.getTime() + days * 86_400_000) };
}

/** Documents hub: review queue, rejected, expiring soon, or everything. */
export async function listDocumentsHub(ctx: TenantContext, f: DocumentFilters, now: Date) {
  const page = f.page ?? 1;
  const tab = f.tab ?? "review";
  const where: Prisma.DocumentWhereInput = {};
  if (tab === "review") where.status = "UPLOADED";
  if (tab === "rejected") where.status = "REJECTED";
  if (tab === "expiring") {
    const { end } = dateWindow(now, f.days ?? 30);
    where.expiryDate = { lte: end };
  }
  if (f.type) where.type = f.type;
  if (f.q) {
    where.OR = [
      { title: { contains: f.q, mode: "insensitive" } },
      { student: { fullName: { contains: f.q, mode: "insensitive" } } },
      { student: { referenceNo: { contains: f.q.toUpperCase() } } },
    ];
  }
  const finalWhere: Prisma.DocumentWhereInput = { AND: [documentScopeWhere(ctx) as Prisma.DocumentWhereInput, where] };
  const orderBy: Prisma.DocumentOrderByWithRelationInput[] = tab === "expiring" ? [{ expiryDate: "asc" }] : [{ updatedAt: tab === "review" ? "asc" : "desc" }];
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.document.count({ where: finalWhere });
    const rows = await tx.document.findMany({ where: finalWhere, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: docListSelect });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

/** Required checklist items with no usable document, across open applications in scope. */
export async function listMissingChecklistItems(ctx: TenantContext, f: DocumentFilters) {
  const page = f.page ?? 1;
  const where: Prisma.ApplicationChecklistItemWhereInput = {
    agencyId: ctx.agencyId,
    required: true,
    waivedAt: null,
    application: { AND: [applicationScopeWhere(ctx) as Prisma.ApplicationWhereInput, { status: { in: ["DRAFT", "DOCUMENTS_PENDING", "READY_TO_SUBMIT"] } }] },
    OR: [{ documentId: null }, { document: { OR: [{ deletedAt: { not: null } }, { currentVersion: 0 }, { status: "REJECTED" }] } }],
    ...(f.type ? { documentType: f.type } : {}),
  };
  return withTenant(ctx.agencyId, async (tx) => {
    const total = await tx.applicationChecklistItem.count({ where });
    const rows = await tx.applicationChecklistItem.findMany({
      where,
      orderBy: [{ application: { createdAt: "asc" } }, { sortOrder: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        label: true,
        documentType: true,
        document: { select: { status: true } },
        application: { select: { id: true, referenceNo: true, status: true, country: true, student: { select: { id: true, fullName: true, referenceNo: true } } } },
      },
    });
    return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
  });
}

/** Counts for the documents hub tabs and the dashboard. */
export async function getDocumentStats(ctx: TenantContext, now: Date) {
  if (!can(ctx, "documents:read")) return null;
  const scope = documentScopeWhere(ctx) as Prisma.DocumentWhereInput;
  const { end } = dateWindow(now, 30);
  return withTenant(ctx.agencyId, async (tx) => {
    const awaitingReview = await tx.document.count({ where: { AND: [scope, { status: "UPLOADED" }] } });
    const rejected = await tx.document.count({ where: { AND: [scope, { status: "REJECTED" }] } });
    const expiringSoon = await tx.document.count({ where: { AND: [scope, { expiryDate: { lte: end } }] } });
    return { awaitingReview, rejected, expiringSoon };
  });
}
