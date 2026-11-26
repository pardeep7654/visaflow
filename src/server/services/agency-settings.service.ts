import "server-only";
import { AppError } from "@/lib/errors";
import { LOGO_MAX_BYTES, sniffRasterImage } from "@/lib/security/image";
import type { RequestMeta } from "@/lib/security/request-meta";
import { requirePermission } from "@/lib/tenant-guards";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { AgencyProfileData } from "@/lib/validations/team";
import { withTenant } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";

export async function getAgencyProfile(ctx: TenantContext) {
  requirePermission(ctx, "agency:settings");
  return withTenant(ctx.agencyId, (tx) =>
    tx.agency.findUniqueOrThrow({
      where: { id: ctx.agencyId },
      select: {
        name: true,
        slug: true,
        legalName: true,
        email: true,
        phone: true,
        website: true,
        gstin: true,
        registrationNumber: true,
        establishedYear: true,
        about: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
        logo: { select: { updatedAt: true } },
      },
    }),
  );
}

export async function updateAgencyProfile(ctx: TenantContext, data: AgencyProfileData, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const before = await tx.agency.findUniqueOrThrow({ where: { id: ctx.agencyId } });
    await tx.agency.update({ where: { id: ctx.agencyId }, data });
    const changed = (Object.keys(data) as (keyof AgencyProfileData)[]).filter((k) => before[k] !== data[k]);
    await recordAudit(
      { action: "agency.updated", entityType: "Agency", entityId: ctx.agencyId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { changed }, ...meta },
      tx,
    );
  });
}

/** Validates by magic bytes (not the declared type) — PNG/JPEG/WebP only, ≤ 512 KB. */
export async function uploadAgencyLogo(ctx: TenantContext, bytes: Uint8Array, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  if (bytes.byteLength === 0) throw new AppError("Choose an image to upload.", "EMPTY_FILE");
  if (bytes.byteLength > LOGO_MAX_BYTES) throw new AppError("The logo must be 512 KB or smaller.", "FILE_TOO_LARGE");
  const mimeType = sniffRasterImage(bytes);
  if (!mimeType) throw new AppError("Upload a PNG, JPEG or WebP image.", "INVALID_IMAGE");

  await withTenant(ctx.agencyId, async (tx) => {
    const data = Buffer.from(bytes);
    await tx.agencyLogo.upsert({
      where: { agencyId: ctx.agencyId },
      update: { data, mimeType, sizeBytes: bytes.byteLength },
      create: { agencyId: ctx.agencyId, data, mimeType, sizeBytes: bytes.byteLength },
    });
    await recordAudit(
      {
        action: "agency.logo_updated",
        entityType: "Agency",
        entityId: ctx.agencyId,
        agencyId: ctx.agencyId,
        actorUserId: ctx.userId,
        metadata: { mimeType, sizeBytes: bytes.byteLength },
        ...meta,
      },
      tx,
    );
  });
}

export async function removeAgencyLogo(ctx: TenantContext, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.agencyLogo.deleteMany({ where: { agencyId: ctx.agencyId } });
    if (count) {
      await recordAudit(
        { action: "agency.logo_removed", entityType: "Agency", entityId: ctx.agencyId, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta },
        tx,
      );
    }
  });
}

/** Any active member may view their agency's logo. */
export async function getAgencyLogo(ctx: TenantContext) {
  return withTenant(ctx.agencyId, (tx) =>
    tx.agencyLogo.findUnique({ where: { agencyId: ctx.agencyId }, select: { data: true, mimeType: true, updatedAt: true } }),
  );
}

/** Logo version for cache-busting URLs (null when no logo). */
export async function getAgencyLogoVersion(ctx: TenantContext): Promise<number | null> {
  const row = await withTenant(ctx.agencyId, (tx) =>
    tx.agencyLogo.findUnique({ where: { agencyId: ctx.agencyId }, select: { updatedAt: true } }),
  );
  return row ? row.updatedAt.getTime() : null;
}
