import type { ApplicationStatus, DocumentStatus, DocumentType, VisaType } from "@/generated/prisma/enums";

// -----------------------------------------------------------------------------
// Application workflow (original spec, Module 5)
// -----------------------------------------------------------------------------

export const APPLICATION_STATUSES = [
  "DRAFT",
  "DOCUMENTS_PENDING",
  "READY_TO_SUBMIT",
  "SUBMITTED",
  "OFFER_RECEIVED",
  "VISA_FILED",
  "APPROVED",
  "REFUSED",
  "WITHDRAWN",
  "CLOSED",
] as const satisfies readonly ApplicationStatus[];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  DRAFT: "Draft",
  DOCUMENTS_PENDING: "Documents pending",
  READY_TO_SUBMIT: "Ready to submit",
  SUBMITTED: "Submitted",
  OFFER_RECEIVED: "Offer received",
  VISA_FILED: "Visa filed",
  APPROVED: "Approved",
  REFUSED: "Refused",
  WITHDRAWN: "Withdrawn",
  CLOSED: "Closed",
};

/**
 * Allowed status moves. Withdrawn is possible from every open stage; decided
 * and withdrawn applications can only be closed; Closed is final. A refused
 * case that is re-lodged is a NEW application (its history stays intact).
 */
export const APPLICATION_TRANSITIONS: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  DRAFT: ["DOCUMENTS_PENDING", "READY_TO_SUBMIT", "WITHDRAWN"],
  DOCUMENTS_PENDING: ["DRAFT", "READY_TO_SUBMIT", "WITHDRAWN"],
  READY_TO_SUBMIT: ["DOCUMENTS_PENDING", "SUBMITTED", "WITHDRAWN"],
  SUBMITTED: ["OFFER_RECEIVED", "VISA_FILED", "REFUSED", "WITHDRAWN"],
  OFFER_RECEIVED: ["VISA_FILED", "WITHDRAWN"],
  VISA_FILED: ["APPROVED", "REFUSED", "WITHDRAWN"],
  APPROVED: ["CLOSED"],
  REFUSED: ["CLOSED"],
  WITHDRAWN: ["CLOSED"],
  CLOSED: [],
};

/** Moves into these statuses require every required checklist item to be verified or waived. */
export const CHECKLIST_GATED_STATUSES: readonly ApplicationStatus[] = ["READY_TO_SUBMIT", "SUBMITTED"];

/** Moves into these statuses require a reason. */
export const REASON_REQUIRED_STATUSES: readonly ApplicationStatus[] = ["REFUSED", "WITHDRAWN"];

/** Statuses in which the application is still being worked on. */
export const OPEN_APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  "DRAFT",
  "DOCUMENTS_PENDING",
  "READY_TO_SUBMIT",
  "SUBMITTED",
  "OFFER_RECEIVED",
  "VISA_FILED",
];

/** Allowed next statuses for an application, taking its visa type into account. */
export function nextApplicationStatuses(from: ApplicationStatus, visaType: VisaType): ApplicationStatus[] {
  return APPLICATION_TRANSITIONS[from].filter((to) => to !== "OFFER_RECEIVED" || visaType === "STUDY");
}

export function canMoveApplication(from: ApplicationStatus, to: ApplicationStatus, visaType: VisaType): boolean {
  return nextApplicationStatuses(from, visaType).includes(to);
}

// -----------------------------------------------------------------------------
// Documents (original spec, Module 6)
// -----------------------------------------------------------------------------

export const DOCUMENT_TYPES = [
  "PASSPORT",
  "ACADEMIC",
  "ENGLISH_TEST",
  "BANK_STATEMENT",
  "SOP",
  "OFFER_LETTER",
  "VISA",
  "OTHER",
] as const satisfies readonly DocumentType[];

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  PASSPORT: "Passport",
  ACADEMIC: "Academic certificate",
  ENGLISH_TEST: "IELTS / PTE / English test",
  BANK_STATEMENT: "Bank statement",
  SOP: "Statement of purpose (SOP)",
  OFFER_LETTER: "Offer letter",
  VISA: "Visa document",
  OTHER: "Other supporting document",
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  UPLOADED: "Awaiting verification",
  VERIFIED: "Verified",
  REJECTED: "Rejected",
};

/** Document types that may only be viewed with `students:pii` (approved decision). */
export const PII_DOCUMENT_TYPES: readonly DocumentType[] = ["PASSPORT"];

/** Approved limit: 10 MB per file. Mirrored by a database CHECK constraint. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Accepted file types. Previewable types open inline; Word files download only. */
export const DOCUMENT_FILE_TYPES = {
  "application/pdf": { extensions: ["pdf"], label: "PDF", preview: "pdf" },
  "image/jpeg": { extensions: ["jpg", "jpeg"], label: "JPG", preview: "image" },
  "image/png": { extensions: ["png"], label: "PNG", preview: "image" },
  "image/webp": { extensions: ["webp"], label: "WebP", preview: "image" },
  [DOCX_MIME]: { extensions: ["docx"], label: "Word", preview: null },
} as const satisfies Record<string, { extensions: readonly string[]; label: string; preview: "pdf" | "image" | null }>;

export type DocumentMime = keyof typeof DOCUMENT_FILE_TYPES;

export const DOCUMENT_MIMES = Object.keys(DOCUMENT_FILE_TYPES) as DocumentMime[];

export function isDocumentMime(value: string): value is DocumentMime {
  return value in DOCUMENT_FILE_TYPES;
}

/** File-input `accept` attribute. */
export const DOCUMENT_ACCEPT = [...DOCUMENT_MIMES, ...Object.values(DOCUMENT_FILE_TYPES).flatMap((t) => t.extensions.map((e) => `.${e}`))].join(",");

/** Days ahead shown in "expiring soon" lists. */
export const EXPIRY_WINDOWS = [30, 60, 90] as const;

/** Signed URL lifetimes (seconds). */
export const UPLOAD_URL_TTL_SECONDS = 5 * 60;
export const DOWNLOAD_URL_TTL_SECONDS = 60;

/** Pending uploads count against the storage quota for this long (then they are abandoned). */
export const PENDING_UPLOAD_RESERVATION_MS = 60 * 60 * 1000;
