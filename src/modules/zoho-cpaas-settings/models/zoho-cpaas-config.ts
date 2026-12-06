/**
 * Data model of the Zoho CPaaS settings. The table holds a single row: the
 * marketplace's one set of Zoho credentials.
 */
import { model } from "@medusajs/framework/utils"

/**
 * Zoho CPaaS settings saved from the admin.
 *
 * `*_api_key` columns hold AES-256-GCM ciphertext (see `../crypto.ts`). The plain
 * key exists only in memory while sending, and the admin API never returns it.
 * `*_templates` columns map Medusa template names to Zoho template references.
 */
export const ZohoCpaasConfig = model.define("zoho_cpaas_config", {
  id: model.id({ prefix: "zcpcfg" }).primaryKey(),
  region: model.text().default("in"),
  default_country_code: model.text().nullable(),

  email_enabled: model.boolean().default(false),
  email_api_key: model.text().nullable(),
  email_from: model.text().nullable(),
  email_bounce_address: model.text().nullable(),
  email_templates: model.json().nullable(),

  sms_enabled: model.boolean().default(false),
  sms_api_key: model.text().nullable(),
  sms_sender_key: model.text().nullable(),
  sms_templates: model.json().nullable(),

  whatsapp_enabled: model.boolean().default(false),
  whatsapp_api_key: model.text().nullable(),
  whatsapp_from: model.text().nullable(),
  whatsapp_agent_id: model.text().nullable(),
  whatsapp_templates: model.json().nullable(),
})
