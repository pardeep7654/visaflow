"use server";

import { z } from "zod";
import {
  agencyNotificationSettingsSchema,
  markReadSchema,
  preferencesSchema,
  whatsappConfigSchema,
  whatsappTemplateSchema,
  type AgencyNotificationSettingsInput,
  type PreferencesInput,
  type WhatsAppConfigInput,
  type WhatsAppTemplateInput,
} from "@/lib/validations/notifications";
import { parseInput, runTenantAction } from "@/server/actions/tenant-action";
import {
  cancelDelivery,
  markNotificationsRead,
  retryDelivery,
  saveAgencyNotificationSettings,
  saveMyPreferences,
} from "@/server/notifications/service";
import { deleteWhatsAppTemplate, saveWhatsAppConfiguration, saveWhatsAppTemplate } from "@/server/notifications/whatsapp-config";

const id = z.uuid();

export async function markReadAction(agencySlug: string, input: { ids: string[] } | { all: true }) {
  return runTenantAction(agencySlug, "notifications.mark_read_failed", (ctx) => markNotificationsRead(ctx, parseInput(markReadSchema, input)));
}

export async function savePreferencesAction(agencySlug: string, input: PreferencesInput) {
  return runTenantAction(agencySlug, "notifications.preferences_failed", (ctx) => saveMyPreferences(ctx, parseInput(preferencesSchema, input)));
}

export async function saveAgencyNotificationSettingsAction(agencySlug: string, input: AgencyNotificationSettingsInput) {
  return runTenantAction(agencySlug, "notifications.settings_failed", (ctx, meta) => saveAgencyNotificationSettings(ctx, parseInput(agencyNotificationSettingsSchema, input), meta));
}

export async function saveWhatsAppConfigAction(agencySlug: string, input: WhatsAppConfigInput) {
  return runTenantAction(agencySlug, "notifications.whatsapp_config_failed", (ctx, meta) => saveWhatsAppConfiguration(ctx, parseInput(whatsappConfigSchema, input), meta));
}

export async function saveWhatsAppTemplateAction(agencySlug: string, input: WhatsAppTemplateInput) {
  return runTenantAction(agencySlug, "notifications.whatsapp_template_failed", (ctx, meta) => saveWhatsAppTemplate(ctx, parseInput(whatsappTemplateSchema, input), meta));
}

export async function deleteWhatsAppTemplateAction(agencySlug: string, templateId: string) {
  return runTenantAction(agencySlug, "notifications.whatsapp_template_delete_failed", (ctx, meta) => deleteWhatsAppTemplate(ctx, parseInput(id, templateId), meta));
}

export async function retryDeliveryAction(agencySlug: string, deliveryId: string) {
  return runTenantAction(agencySlug, "notifications.retry_failed", (ctx, meta) => retryDelivery(ctx, parseInput(id, deliveryId), meta));
}

export async function cancelDeliveryAction(agencySlug: string, deliveryId: string) {
  return runTenantAction(agencySlug, "notifications.cancel_failed", (ctx, meta) => cancelDelivery(ctx, parseInput(id, deliveryId), meta));
}
