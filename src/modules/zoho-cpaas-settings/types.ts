/**
 * Types of the Zoho CPaaS settings module: module options, the stored row (derived
 * from the data model), the admin view and the save input.
 */
import type { InferTypeOf } from "@medusajs/framework/types"

import type { ZohoCpaasConfig } from "./models/zoho-cpaas-config"

/** The three Zoho channels the settings cover. */
export type ZohoCpaasSettingsChannel = "email" | "sms" | "whatsapp"

/** Options passed to the module in `medusa-config.ts`. */
export type ZohoCpaasSettingsModuleOptions = {
  /**
   * Secret used to encrypt stored API keys. Changing it makes saved keys
   * unreadable. Required in production (at least 32 characters).
   */
  encryptionSecret?: string
  /** Channels that have API keys in environment variables, shown in the admin as a fallback. */
  envChannels?: ZohoCpaasSettingsChannel[]
}

/**
 * One stored settings row, typed from the data model. API key columns hold
 * ciphertext (`v1.<iv>.<tag>.<data>`), never plain keys.
 */
export type ZohoCpaasConfigDTO = InferTypeOf<typeof ZohoCpaasConfig>

/** Per-channel part of the admin view. */
type ChannelView = {
  enabled: boolean
  /** Whether an API key is saved (encrypted) for this channel. */
  api_key_set: boolean
  /** Last four characters of the saved key, e.g. "••••ab12". Null when none is saved. */
  api_key_hint: string | null
  /** True when the saved key can't be decrypted (the encryption secret changed). */
  api_key_unreadable: boolean
  /** True when an environment variable provides a key, used if none is saved here. */
  env_fallback: boolean
  /** Medusa template name → Zoho template reference. */
  templates: Record<string, string>
}

/** What the admin receives. It never contains API keys. */
export type ZohoCpaasSettingsView = {
  /** False until the settings are saved the first time. */
  configured: boolean
  region: string
  default_country_code: string | null
  email: ChannelView & { from: string | null; bounce_address: string | null }
  sms: ChannelView & { sender_key: string | null }
  whatsapp: ChannelView & { from: string | null; agent_id: string | null }
  updated_at: string | null
}

/** Per-channel part of a save request. Every field is optional: omitted means "keep". */
type ChannelInput = {
  enabled?: boolean
  /** New API key. Omit to keep the saved one. */
  api_key?: string
  /** Remove the saved API key. */
  clear_api_key?: boolean
  templates?: Record<string, string>
}

/** What the admin sends when saving. Omitted fields keep their stored value. */
export type ZohoCpaasSettingsInput = {
  region?: string
  default_country_code?: string | null
  email?: ChannelInput & {
    from?: string | null
    bounce_address?: string | null
  }
  sms?: ChannelInput & { sender_key?: string | null }
  whatsapp?: ChannelInput & { from?: string | null; agent_id?: string | null }
}
