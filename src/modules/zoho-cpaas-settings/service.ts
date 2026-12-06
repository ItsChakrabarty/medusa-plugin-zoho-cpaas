/**
 * Service of the Zoho CPaaS settings module.
 *
 * It stores the marketplace's Zoho credentials (one row), encrypts API keys at
 * rest, gives the admin a masked view and feeds decrypted settings to the
 * plugin's notification provider through its runtime-config resolver.
 *
 * Writes are only reached through the `update-zoho-cpaas-settings` workflow; the
 * workflow step also clears the provider's cached config after a write.
 */
import {
  InjectManager,
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"
import type { Context, Logger } from "@medusajs/framework/types"
import {
  setZohoCpaasConfigResolver,
  type ZohoCpaasRuntimeConfig,
} from "../../lib"

import {
  decryptSecret,
  encryptSecret,
  resolveEncryptionSecret,
  secretHint,
} from "../../lib/secret-crypto"
import { ZohoCpaasConfig } from "./models/zoho-cpaas-config"
import type {
  ZohoCpaasConfigDTO,
  ZohoCpaasSettingsChannel,
  ZohoCpaasSettingsInput,
  ZohoCpaasSettingsModuleOptions,
  ZohoCpaasSettingsView,
} from "./types"

/** Columns that exist once per channel, e.g. `sms_enabled`, `sms_api_key`. */
type ChannelField = "enabled" | "api_key" | "templates"

/** Columns that can be written (everything except ids and timestamps). */
type WritableRow = Partial<
  Omit<ZohoCpaasConfigDTO, "id" | "created_at" | "updated_at" | "deleted_at">
>

/** The channels, in the order they appear in the admin. */
const CHANNELS: ZohoCpaasSettingsChannel[] = ["email", "sms", "whatsapp"]

/**
 * Builds the column name of a per-channel field with its literal type, so reads
 * and writes stay type-checked without casts.
 *
 * @param channel - The channel, e.g. `"sms"`.
 * @param field - The field, e.g. `"api_key"`.
 * @returns The column name, e.g. `"sms_api_key"`.
 */
function column_<C extends ZohoCpaasSettingsChannel, F extends ChannelField>(
  channel: C,
  field: F
): `${C}_${F}` {
  return `${channel}_${field}`
}

/**
 * Trims a text value and turns empty input into `null`, so clearing a field in
 * the admin stores "not set" rather than an empty string.
 *
 * @param value - Text from the admin form.
 * @returns The trimmed text, or `null` when it is empty or missing.
 */
function emptyToNull_(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

/**
 * Module service. `MedusaService` generates `listZohoCpaasConfigs`,
 * `createZohoCpaasConfigs`, `updateZohoCpaasConfigs`, `deleteZohoCpaasConfigs`
 * and the rest. The custom methods below only add encryption, masking and the
 * single-row convention on top.
 */
export default class ZohoCpaasSettingsModuleService extends MedusaService({
  ZohoCpaasConfig,
}) {
  /** Secret API keys are encrypted with. */
  protected readonly secret_: string
  /** Channels with keys in env variables (for the "Using env key" badge). */
  protected readonly envChannels_: Set<ZohoCpaasSettingsChannel>
  /** Medusa's logger, when available. */
  protected readonly logger_?: Logger

  /**
   * Called once per process when Medusa loads the module.
   *
   * It also registers this service as the provider's runtime-config resolver,
   * which is how keys saved in the admin reach the notification provider.
   *
   * @param container - The module's container; `logger` is used if present.
   * @param options - Module options from `medusa-config.ts`.
   */
  constructor(
    container: Record<string, unknown>,
    options: ZohoCpaasSettingsModuleOptions = {}
  ) {
    // MedusaService needs the exact constructor arguments it was called with.
    // eslint-disable-next-line prefer-rest-params
    super(...arguments)
    this.logger_ = container.logger as Logger | undefined
    this.envChannels_ = new Set(options.envChannels ?? [])

    // Refuses to start in production without a strong secret (see
    // resolveEncryptionSecret); falls back with a warning in development.
    this.secret_ = resolveEncryptionSecret({
      encryptionSecret: options.encryptionSecret,
      label: "Zoho CPaaS settings",
      warn: (message) => this.logger_?.warn(message),
    })

    // The provider calls this (cached for 30 s per process) before each send.
    setZohoCpaasConfigResolver(() => this.getRuntimeConfig(), {
      ttlMs: 30_000,
    })
  }

  /**
   * Returns the settings row, or null before anything has been saved. If several
   * rows exist (which shouldn't happen), the oldest one wins.
   *
   * @param sharedContext - Medusa context, injected by `@InjectManager`.
   * @returns The stored row, with API keys still encrypted.
   */
  @InjectManager()
  async getConfigRow(
    @MedusaContext() sharedContext: Context = {}
  ): Promise<ZohoCpaasConfigDTO | null> {
    const [row] = await this.listZohoCpaasConfigs(
      {},
      { take: 1, order: { created_at: "ASC" } },
      sharedContext
    )
    return row ?? null
  }

  /**
   * Returns the settings for the admin, with API keys masked.
   *
   * @param sharedContext - Medusa context, injected by `@InjectManager`.
   * @returns The masked view (defaults when nothing is saved yet).
   */
  @InjectManager()
  async getAdminView(
    @MedusaContext() sharedContext: Context = {}
  ): Promise<ZohoCpaasSettingsView> {
    return this.toView_(await this.getConfigRow(sharedContext))
  }

  /**
   * Returns the settings as the notification provider's runtime config, with API
   * keys decrypted. A disabled channel is returned as `{ enabled: false }`, so it
   * also overrides env-configured keys.
   *
   * @param sharedContext - Medusa context, injected by `@InjectManager`.
   * @returns The runtime config, or `undefined` before anything is saved (the
   *   provider then uses env settings only).
   */
  @InjectManager()
  async getRuntimeConfig(
    @MedusaContext() sharedContext: Context = {}
  ): Promise<ZohoCpaasRuntimeConfig | undefined> {
    const row = await this.getConfigRow(sharedContext)
    if (!row) {
      return undefined
    }

    /**
     * Decrypts one stored key. An unreadable key becomes `undefined`, so the
     * provider falls back to the env key (or reports the channel as unconfigured).
     *
     * @param token - The stored ciphertext.
     * @returns The plain key, or `undefined`.
     */
    const key = (token: string | null) =>
      decryptSecret(token, this.secret_) ?? undefined

    /**
     * Reads a channel's template map from its JSON column.
     *
     * @param value - The stored JSON.
     * @returns The map, or `undefined` when none is stored.
     */
    const templates = (value: unknown) =>
      (value as Record<string, string> | null) ?? undefined

    return {
      region: row.region as ZohoCpaasRuntimeConfig["region"],
      defaultCountryCode: row.default_country_code ?? undefined,
      email: row.email_enabled
        ? {
            apiKey: key(row.email_api_key),
            from: row.email_from ?? undefined,
            bounceAddress: row.email_bounce_address ?? undefined,
            templates: templates(row.email_templates),
          }
        : { enabled: false },
      sms: row.sms_enabled
        ? {
            apiKey: key(row.sms_api_key),
            senderKey: row.sms_sender_key ?? undefined,
            templates: templates(row.sms_templates),
          }
        : { enabled: false },
      whatsapp: row.whatsapp_enabled
        ? {
            apiKey: key(row.whatsapp_api_key),
            from: row.whatsapp_from ?? undefined,
            agentId: row.whatsapp_agent_id ?? undefined,
            templates: templates(row.whatsapp_templates),
          }
        : { enabled: false },
    }
  }

  /**
   * Saves settings, creating the row on first save. Fields missing from `input`
   * keep their stored values; new API keys are encrypted before storage.
   *
   * @param input - Validated input from the admin.
   * @param sharedContext - Medusa context, injected by `@InjectTransactionManager`.
   * @returns The masked view of the saved settings.
   */
  @InjectTransactionManager()
  async saveSettings(
    input: ZohoCpaasSettingsInput,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<ZohoCpaasSettingsView> {
    const existing = await this.getConfigRow(sharedContext)
    const data: WritableRow = {}

    if (input.region !== undefined) {
      data.region = input.region
    }
    if (input.default_country_code !== undefined) {
      data.default_country_code = emptyToNull_(input.default_country_code)
    }

    // Shared per-channel fields: on/off switch, API key (new, removed or kept)
    // and template mapping. A channel missing from the input is left unchanged.
    for (const channel of CHANNELS) {
      const c = input[channel]
      if (!c) {
        continue
      }
      if (c.enabled !== undefined) {
        data[column_(channel, "enabled")] = c.enabled
      }
      if (c.clear_api_key) {
        data[column_(channel, "api_key")] = null
      } else if (c.api_key) {
        data[column_(channel, "api_key")] = encryptSecret(
          c.api_key.trim(),
          this.secret_
        )
      }
      if (c.templates !== undefined) {
        data[column_(channel, "templates")] = c.templates
      }
    }

    // Channel-specific fields.
    if (input.email?.from !== undefined) {
      data.email_from = emptyToNull_(input.email.from)
    }
    if (input.email?.bounce_address !== undefined) {
      data.email_bounce_address = emptyToNull_(input.email.bounce_address)
    }
    if (input.sms?.sender_key !== undefined) {
      data.sms_sender_key = emptyToNull_(input.sms.sender_key)
    }
    if (input.whatsapp?.from !== undefined) {
      data.whatsapp_from = emptyToNull_(input.whatsapp.from)
    }
    if (input.whatsapp?.agent_id !== undefined) {
      data.whatsapp_agent_id = emptyToNull_(input.whatsapp.agent_id)
    }

    if (existing) {
      await this.updateZohoCpaasConfigs(
        { id: existing.id, ...data },
        sharedContext
      )
    } else {
      await this.createZohoCpaasConfigs(data, sharedContext)
    }
    return this.toView_(await this.getConfigRow(sharedContext))
  }

  /**
   * Puts back an earlier state of the settings. The workflow's compensation uses
   * it to undo a save when a later step fails.
   *
   * @param previous - The row as it was before the save, or `null` when there
   *   was none (then the row created by the save is deleted).
   * @param sharedContext - Medusa context, injected by `@InjectTransactionManager`.
   */
  @InjectTransactionManager()
  async restoreConfigRow(
    previous: ZohoCpaasConfigDTO | null,
    @MedusaContext() sharedContext: Context = {}
  ): Promise<void> {
    const current = await this.getConfigRow(sharedContext)
    if (!previous) {
      if (current) {
        await this.deleteZohoCpaasConfigs(current.id, sharedContext)
      }
      return
    }
    // Timestamps are managed by the database; restore only the content columns.
    const { created_at, updated_at, deleted_at, ...content } = previous
    void created_at
    void updated_at
    void deleted_at
    await this.updateZohoCpaasConfigs(content, sharedContext)
  }

  /**
   * Builds the admin view of a row. API keys are decrypted only to compute the
   * hint; the plain key never leaves this method.
   *
   * @param row - The stored row, or `null` when nothing has been saved.
   * @returns The masked view.
   */
  protected toView_(row: ZohoCpaasConfigDTO | null): ZohoCpaasSettingsView {
    /**
     * Builds the shared per-channel part of the view.
     *
     * @param channel - The channel to describe.
     * @returns Enabled flag, key status and hint, env fallback and templates.
     */
    const channelView = (channel: ZohoCpaasSettingsChannel) => {
      const token = row?.[column_(channel, "api_key")] ?? null
      const plain = decryptSecret(token, this.secret_)
      return {
        enabled: Boolean(row?.[column_(channel, "enabled")]),
        api_key_set: !!token,
        api_key_hint: secretHint(plain),
        api_key_unreadable: !!token && !plain,
        env_fallback: this.envChannels_.has(channel),
        templates:
          (row?.[column_(channel, "templates")] as Record<
            string,
            string
          > | null) ?? {},
      }
    }

    return {
      configured: !!row,
      region: row?.region ?? "in",
      default_country_code: row?.default_country_code ?? null,
      email: {
        ...channelView("email"),
        from: row?.email_from ?? null,
        bounce_address: row?.email_bounce_address ?? null,
      },
      sms: { ...channelView("sms"), sender_key: row?.sms_sender_key ?? null },
      whatsapp: {
        ...channelView("whatsapp"),
        from: row?.whatsapp_from ?? null,
        agent_id: row?.whatsapp_agent_id ?? null,
      },
      updated_at: row?.updated_at
        ? new Date(row.updated_at).toISOString()
        : null,
    }
  }
}
