import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { isUniqueViolation } from "@/lib/db-errors";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import type { RequestMeta } from "@/lib/security/request-meta";
import { encryptPii, whatsappSecretAad, whatsappTokenAad } from "@/lib/security/pii-crypto";
import { requirePermission } from "@/lib/tenant-guards";
import { withTenant } from "@/server/db/scoped";
import { recordAudit } from "@/server/services/audit.service";
import type { TenantContext } from "@/server/services/tenant-resolver";
import type { WhatsAppPurpose, WhatsAppTemplateCategory } from "@/generated/prisma/enums";

/*
 * Per-agency WhatsApp Business (Cloud API) configuration. The access token and
 * app secret are encrypted with the PII key under agency-bound associated
 * data, so a ciphertext copied to another agency (or to a passport column)
 * can't be decrypted. Secrets are write-only: the UI only ever sees "set" and
 * the token's last 4 characters. The webhook verify token is shown ONCE.
 */

export { whatsappSecretAad, whatsappTokenAad };
export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export async function getWhatsAppSetup(ctx: TenantContext) {
  requirePermission(ctx, "agency:settings");
  return withTenant(ctx.agencyId, async (tx) => {
    const config = await tx.whatsAppConfiguration.findUnique({ where: { agencyId: ctx.agencyId } });
    const templates = await tx.whatsAppTemplate.findMany({ where: { agencyId: ctx.agencyId }, orderBy: [{ purpose: "asc" }, { language: "asc" }] });
    return {
      config: config
        ? {
            phoneNumberId: config.phoneNumberId,
            businessAccountId: config.businessAccountId,
            displayPhoneNumber: config.displayPhoneNumber,
            accessTokenLast4: config.accessTokenLast4,
            defaultLanguage: config.defaultLanguage,
            isEnabled: config.isEnabled,
            lastWebhookAt: config.lastWebhookAt,
            webhookVerifiedAt: config.webhookVerifiedAt,
            webhookUrl: `${env().APP_URL}/api/webhooks/whatsapp/${config.webhookKey}`,
            updatedAt: config.updatedAt,
          }
        : null,
      templates,
      sendingEnabledOnServer: env().WHATSAPP_SEND_ENABLED === "true",
    };
  });
}

/**
 * Saves the connection. Secrets are optional on update (blank = keep the
 * stored value). Returns the verify token ONLY when it was (re)generated.
 */
export async function saveWhatsAppConfiguration(
  ctx: TenantContext,
  input: { phoneNumberId: string; businessAccountId: string; displayPhoneNumber: string | null; accessToken: string | null; appSecret: string | null; defaultLanguage: string; isEnabled: boolean; regenerateVerifyToken: boolean },
  meta: RequestMeta,
): Promise<{ verifyToken: string | null }> {
  requirePermission(ctx, "agency:settings");
  return withTenant(ctx.agencyId, async (tx) => {
    const existing = await tx.whatsAppConfiguration.findUnique({ where: { agencyId: ctx.agencyId } });
    if (!existing && (!input.accessToken || !input.appSecret)) {
      throw new AppError("Enter the access token and the app secret to connect WhatsApp.", "SECRETS_REQUIRED", { accessToken: "Required" });
    }
    const newToken = existing && !input.regenerateVerifyToken ? null : randomBytes(24).toString("base64url");
    const secrets = {
      ...(input.accessToken ? { accessTokenCiphertext: encryptPii(input.accessToken, whatsappTokenAad(ctx.agencyId)).ciphertext, accessTokenLast4: input.accessToken.slice(-4) } : {}),
      ...(input.appSecret ? { appSecretCiphertext: encryptPii(input.appSecret, whatsappSecretAad(ctx.agencyId)).ciphertext } : {}),
      ...(newToken ? { verifyTokenHash: sha256(newToken), webhookVerifiedAt: null } : {}),
    };
    const plain = { phoneNumberId: input.phoneNumberId, businessAccountId: input.businessAccountId, displayPhoneNumber: input.displayPhoneNumber, defaultLanguage: input.defaultLanguage, isEnabled: input.isEnabled, updatedByUserId: ctx.userId };
    if (existing) {
      await tx.whatsAppConfiguration.update({ where: { agencyId: ctx.agencyId }, data: { ...plain, ...secrets } });
    } else {
      await tx.whatsAppConfiguration.create({
        data: {
          agencyId: ctx.agencyId,
          ...plain,
          accessTokenCiphertext: secrets.accessTokenCiphertext!,
          accessTokenLast4: secrets.accessTokenLast4!,
          appSecretCiphertext: secrets.appSecretCiphertext!,
          verifyTokenHash: secrets.verifyTokenHash!,
          webhookKey: randomBytes(24).toString("base64url"),
        },
      });
    }
    // Audit WHAT changed, never the values.
    await recordAudit(
      {
        action: "notifications.whatsapp_config_saved",
        entityType: "Agency",
        entityId: ctx.agencyId,
        agencyId: ctx.agencyId,
        actorUserId: ctx.userId,
        metadata: { enabled: input.isEnabled, accessCredentialUpdated: !!input.accessToken, signingCredentialUpdated: !!input.appSecret, webhookVerificationReset: !!newToken, phoneNumberId: input.phoneNumberId },
        ...meta,
      },
      tx,
    );
    return { verifyToken: newToken };
  });
}

export async function saveWhatsAppTemplate(
  ctx: TenantContext,
  input: { templateId: string | null; purpose: WhatsAppPurpose; templateName: string; language: string; category: WhatsAppTemplateCategory; parameters: string[]; isActive: boolean },
  meta: RequestMeta,
) {
  requirePermission(ctx, "agency:settings");
  const { templateId, ...data } = input;
  try {
    await withTenant(ctx.agencyId, async (tx) => {
      if (templateId) {
        const { count } = await tx.whatsAppTemplate.updateMany({ where: { id: templateId, agencyId: ctx.agencyId }, data });
        if (!count) throw new AppError("Template mapping not found.", "NOT_FOUND");
      } else {
        await tx.whatsAppTemplate.create({ data: { agencyId: ctx.agencyId, ...data } });
      }
      await recordAudit({ action: "notifications.whatsapp_template_saved", entityType: "WhatsAppTemplate", entityId: templateId, agencyId: ctx.agencyId, actorUserId: ctx.userId, metadata: { purpose: data.purpose, templateName: data.templateName, language: data.language, active: data.isActive }, ...meta }, tx);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError("This purpose already has a template in that language.", "DUPLICATE", { language: "Already mapped" });
    throw err;
  }
}

export async function deleteWhatsAppTemplate(ctx: TenantContext, templateId: string, meta: RequestMeta) {
  requirePermission(ctx, "agency:settings");
  await withTenant(ctx.agencyId, async (tx) => {
    const { count } = await tx.whatsAppTemplate.deleteMany({ where: { id: templateId, agencyId: ctx.agencyId } });
    if (!count) throw new AppError("Template mapping not found.", "NOT_FOUND");
    await recordAudit({ action: "notifications.whatsapp_template_deleted", entityType: "WhatsAppTemplate", entityId: templateId, agencyId: ctx.agencyId, actorUserId: ctx.userId, ...meta }, tx);
  });
}
