import type { DocumentStatus } from "@/generated/prisma/enums";

export type ChecklistItemState = "MISSING" | "UPLOADED" | "VERIFIED" | "REJECTED" | "WAIVED";

export type ReadinessItem = {
  label: string;
  required: boolean;
  waivedAt: Date | null;
  /** The linked document, if any (deleted documents are unlinked). */
  document: { status: DocumentStatus; currentVersion: number; deletedAt: Date | null } | null;
};

export function checklistItemState(item: ReadinessItem): ChecklistItemState {
  if (item.waivedAt) return "WAIVED";
  const doc = item.document;
  if (!doc || doc.deletedAt || doc.currentVersion < 1) return "MISSING";
  return doc.status;
}

export type Readiness = {
  total: number;
  required: number;
  /** Required items that are verified or waived. */
  satisfied: number;
  /** Labels of required items still blocking submission. */
  blocking: string[];
  ready: boolean;
};

/**
 * The submission gate: every REQUIRED item must be verified, or waived with a
 * reason by someone allowed to verify documents. Optional items never block.
 */
export function checklistReadiness(items: readonly ReadinessItem[]): Readiness {
  const required = items.filter((i) => i.required);
  const blocking = required.filter((i) => !["VERIFIED", "WAIVED"].includes(checklistItemState(i))).map((i) => i.label);
  return {
    total: items.length,
    required: required.length,
    satisfied: required.length - blocking.length,
    blocking,
    ready: blocking.length === 0,
  };
}
