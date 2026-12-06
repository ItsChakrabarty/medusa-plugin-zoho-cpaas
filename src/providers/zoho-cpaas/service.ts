/**
 * The Medusa notification provider for Zoho CPaaS.
 *
 * Medusa's notification module calls `send()` once per notification. This class
 * routes each notification to the right Zoho channel (email, SMS or WhatsApp),
 * builds the Zoho request body and returns Zoho's id so Medusa can store it as
 * the notification's `external_id`.
 */
import {
  AbstractNotificationProviderService,
  MedusaError,
} from "@medusajs/framework/utils"
import type { Logger, NotificationTypes } from "@medusajs/framework/types"

import { ZohoCpaasClient } from "../../lib/client"
import { ZohoCpaasError } from "../../lib/errors"
import { normalizeRegion } from "../../lib/regions"
import {
  getZohoCpaasRuntimeConfig,
  hasZohoCpaasConfigResolver,
  mergeZohoCpaasOptions,
} from "../../lib/runtime"
import type {
  EmailAddress,
  EmailAddressInput,
  ZohoCpaasChannel,
  ZohoCpaasOptions,
  ZohoEmailAttachment,
  ZohoEmailRecipient,
  ZohoEmailRequest,
  ZohoEmailTemplateRequest,
  ZohoInlineImage,
} from "../../lib/types"
import {
  maskRecipient,
  normalizePhone,
  parseEmailAddress,
  parseEmailList,
  resolveTemplate,
  toMergeInfo,
  type TemplateRef,
} from "../../lib/utils"

/** What Medusa injects into the provider's constructor. */
type InjectedDependencies = {
  logger: Logger
}

type SendDTO = NotificationTypes.ProviderSendNotificationDTO
type SendResult = NotificationTypes.ProviderSendNotificationResultsDTO

/** `provider_data` of a notification: free-form, so values are checked before use. */
type ProviderData = Record<string, unknown>

/** Medusa channel name → Zoho channel, before any `channelMap` overrides. */
const DEFAULT_CHANNEL_MAP: Record<string, ZohoCpaasChannel> = {
  email: "email",
  sms: "sms",
  whatsapp: "whatsapp",
}

/** Every Zoho channel this provider can send through. */
const ZOHO_CHANNELS: ZohoCpaasChannel[] = ["email", "sms", "whatsapp"]

/**
 * Medusa notification provider for Zoho CPaaS: email, SMS and WhatsApp.
 *
 * Register it once under the notification module with every channel it should
 * handle, e.g. `channels: ["email", "sms", "whatsapp"]`.
 */
export class ZohoCpaasNotificationService extends AbstractNotificationProviderService {
  /** Provider id Medusa uses in `provider_id` (`notification_zoho-cpaas_<id>`). */
  static identifier = "zoho-cpaas"

  /** Static options from `medusa-config.ts`. */
  protected readonly options_: ZohoCpaasOptions
  /** Medusa's logger. Never receives API keys; recipients are masked. */
  protected readonly logger_: Logger
  /** Medusa channel name → Zoho channel (defaults merged with `channelMap`). */
  protected readonly channelMap_: Record<string, ZohoCpaasChannel>
  /** One API client per region/base URL, reused across sends. */
  protected readonly clients_ = new Map<string, ZohoCpaasClient>()
  /** Client for the static options, exposed through {@link getClient}. */
  protected readonly client_: ZohoCpaasClient

  /**
   * Validates the options in `medusa-config.ts` when Medusa starts, so mistakes
   * fail fast instead of on the first notification.
   *
   * With `runtimeConfig: true`, credentials may arrive later from a resolver, so
   * only the structure (region, channel names, `onUnconfigured`) is checked here,
   * and credentials are checked on each send.
   *
   * @param options - The provider's `options` object.
   * @throws MedusaError (`INVALID_DATA`) describing the first problem found.
   */
  static validateOptions(options: Record<string, unknown>): void {
    const o = options as ZohoCpaasOptions

    /**
     * Throws a consistently prefixed validation error.
     *
     * @param msg - What is wrong and how to fix it.
     */
    const fail = (msg: string): never => {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Zoho CPaaS notification provider: ${msg}`
      )
    }

    if (o.region !== undefined && !normalizeRegion(o.region)) {
      fail(
        `unknown region "${o.region}". Use one of com, eu, in, com.au, jp, ca, ae, sg, uk, sa.`
      )
    }
    if (
      o.onUnconfigured !== undefined &&
      !["error", "skip"].includes(o.onUnconfigured)
    ) {
      fail('`onUnconfigured` must be "error" or "skip".')
    }

    // Every custom mapping must point at a real Zoho channel.
    for (const [name, target] of Object.entries(o.channelMap ?? {})) {
      if (!ZOHO_CHANNELS.includes(target)) {
        fail(
          `channelMap["${name}"] must be one of ${ZOHO_CHANNELS.join(", ")}.`
        )
      }
    }

    // Every Medusa channel routed to this provider must map to a Zoho channel.
    const map = { ...DEFAULT_CHANNEL_MAP, ...(o.channelMap ?? {}) }
    for (const channel of o.channels ?? []) {
      if (!map[channel]) {
        fail(
          `channel "${channel}" is not mapped to a Zoho channel. Add it to \`channelMap\`.`
        )
      }
    }

    // With runtime config, credentials may arrive later and are checked at send time.
    if (o.runtimeConfig) {
      return
    }

    if (!o.email && !o.sms && !o.whatsapp) {
      fail(
        "configure at least one of `email`, `sms` or `whatsapp` (or enable `runtimeConfig`)."
      )
    }

    // Each configured Zoho channel must be complete (API key plus its required fields).
    for (const channel of ZOHO_CHANNELS) {
      const problem = missingConfig_(channel, o)
      if (o[channel] && problem) {
        fail(problem)
      }
    }

    // Each Medusa channel routed here needs its Zoho channel configured.
    for (const channel of o.channels ?? []) {
      const target = map[channel]!
      if (!o[target]) {
        fail(
          `channel "${channel}" needs the \`${target}\` options to be configured.`
        )
      }
    }
  }

  /**
   * Called by Medusa once at startup.
   *
   * @param deps - Medusa's injected dependencies; only the logger is used.
   * @param options - The provider's options from `medusa-config.ts`.
   */
  constructor({ logger }: InjectedDependencies, options: ZohoCpaasOptions) {
    super()
    this.logger_ = logger
    this.options_ = options
    this.channelMap_ = { ...DEFAULT_CHANNEL_MAP, ...(options.channelMap ?? {}) }
    this.client_ = this.clientFor_(options)

    // SMS only exists in Zoho's India data center; warn early instead of failing later.
    const region = normalizeRegion(options.region) ?? "com"
    if (options.sms && region !== "in" && !options.baseUrl) {
      this.logger_?.warn?.(
        `Zoho CPaaS: SMS is only offered in the IN data center, but region is "${region}". SMS sends may fail.`
      )
    }
  }

  /**
   * Sends one notification. Medusa's notification module calls this.
   *
   * Steps:
   * 1. Map the Medusa channel to a Zoho channel.
   * 2. Load runtime credentials, if a resolver is registered.
   * 3. Check the channel is configured. If not, skip or fail per `onUnconfigured`.
   * 4. Hand off to the channel-specific sender.
   *
   * @param notification - The notification to send (recipient, channel, template, data, ...).
   * @returns `{ id }` with Zoho's message id (SMS/WhatsApp) or request id (email),
   *   or `{}` when skipped because the channel isn't configured.
   * @throws MedusaError for invalid input, unmapped channels, missing configuration
   *   (unless skipping) and Zoho errors (with Zoho's codes in the message).
   */
  async send(notification: SendDTO): Promise<SendResult> {
    if (!notification) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "No notification to send."
      )
    }
    const channel = this.channelMap_[notification.channel]
    if (!channel) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Zoho CPaaS: channel "${notification.channel}" is not mapped. Add it to \`channelMap\`.`
      )
    }

    const opts = await this.effectiveOptions_()
    const problem = missingConfig_(channel, opts)
    if (problem) {
      if (opts.onUnconfigured === "skip") {
        this.logger_?.warn?.(
          `Zoho CPaaS: skipped ${channel} notification to ${maskRecipient(
            String(notification.to ?? "")
          )}: ${problem}`
        )
        return {}
      }
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Zoho CPaaS: ${problem}`
      )
    }

    try {
      const client = this.clientFor_(opts)
      switch (channel) {
        case "email":
          return await this.sendEmail_(notification, opts, client)
        case "sms":
          return await this.sendSms_(notification, opts, client)
        case "whatsapp":
          return await this.sendWhatsApp_(notification, opts, client)
      }
    } catch (error) {
      throw this.toMedusaError_(channel, notification, error)
    }
  }

  /**
   * Returns the API client for the static options, e.g. to poll delivery status
   * with `getSmsMessage` from your own code.
   *
   * @returns The {@link ZohoCpaasClient} built from `medusa-config.ts` options.
   */
  getClient(): ZohoCpaasClient {
    return this.client_
  }

  /**
   * Returns the options to send with: static options, with runtime configuration
   * applied when a resolver is registered.
   *
   * If the resolver fails and there is no cached value, it logs a warning and uses
   * the static options, so a database outage doesn't block env-configured channels.
   *
   * @returns The effective options.
   */
  protected async effectiveOptions_(): Promise<ZohoCpaasOptions> {
    if (!this.options_.runtimeConfig && !hasZohoCpaasConfigResolver()) {
      return this.options_
    }
    try {
      return mergeZohoCpaasOptions(
        this.options_,
        await getZohoCpaasRuntimeConfig()
      )
    } catch (error) {
      this.logger_?.warn?.(
        `Zoho CPaaS: could not load runtime configuration, using static options: ${
          (error as Error)?.message
        }`
      )
      return this.options_
    }
  }

  /**
   * Returns a cached API client for the options' region and base URL, creating it
   * on first use. Runtime settings may switch region, so clients are keyed by both.
   *
   * @param opts - Options carrying region, base URL, timeout and retries.
   * @returns The client.
   */
  protected clientFor_(opts: ZohoCpaasOptions): ZohoCpaasClient {
    const region = normalizeRegion(opts.region) ?? "com"
    const key = `${region}|${opts.baseUrl ?? ""}`
    let client = this.clients_.get(key)
    if (!client) {
      client = new ZohoCpaasClient({
        region,
        baseUrl: opts.baseUrl,
        timeoutMs: opts.timeoutMs,
        maxRetries: opts.maxRetries,
      })
      this.clients_.set(key, client)
    }
    return client
  }

  // ---- channels -----------------------------------------------------------------

  /**
   * Sends an email.
   *
   * If the notification carries `content.html` or `content.text`, the email is
   * sent as-is (`/email`). Otherwise it is rendered from a Zoho template
   * (`/email/template`). `provider_data.template_key` / `template_alias` force the
   * template path even when content is present.
   *
   * @param n - The notification.
   * @param opts - Effective options; `opts.email` is known to be complete.
   * @param client - API client for the effective region.
   * @returns `{ id }` with Zoho's `request_id` (Zoho's email API has no message id).
   * @throws MedusaError for a missing recipient or subject; ZohoCpaasError from the API.
   */
  protected async sendEmail_(
    n: SendDTO,
    opts: ZohoCpaasOptions,
    client: ZohoCpaasClient
  ): Promise<SendResult> {
    const cfg = opts.email!
    const pd: ProviderData = n.provider_data ?? {}

    const to = parseEmailList(n.to)
    if (!to.length) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Email notification has no recipient."
      )
    }

    // Fields shared by both endpoints. Per-message provider_data wins over channel defaults.
    const common = {
      from: parseEmailAddress(
        (pd.from as EmailAddressInput | undefined) ?? n.from ?? cfg.from
      ),
      to: to.map(asRecipient_),
      cc: optionalList_(parseEmailList(pd.cc).map(asRecipient_)),
      bcc: optionalList_(parseEmailList(pd.bcc).map(asRecipient_)),
      reply_to: optionalList_(parseEmailList(pd.reply_to ?? cfg.replyTo)),
      bounce_address: pdString_(pd, "bounce_address") ?? cfg.bounceAddress,
      track_opens: pdBoolean_(pd, "track_opens") ?? cfg.trackOpens,
      track_clicks: pdBoolean_(pd, "track_clicks") ?? cfg.trackClicks,
      client_reference: pdString_(pd, "client_reference"),
    }

    const content = n.content ?? undefined
    const explicitTemplate =
      pdString_(pd, "template_key") ?? pdString_(pd, "template_alias")
    const useRawBody = !explicitTemplate && !!(content?.html || content?.text)
    const { attachments, inlineImages } = mapAttachments_(
      n.attachments ?? [],
      useRawBody
    )

    let requestId: string | undefined
    if (useRawBody) {
      const subject = content?.subject ?? pdString_(pd, "subject")
      if (!subject) {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Email content needs a `subject`."
        )
      }
      const body: ZohoEmailRequest = compact_({
        ...common,
        subject,
        htmlbody: content?.html,
        textbody: content?.text,
        attachments: optionalList_(attachments),
        inline_images: optionalList_(inlineImages),
        mime_headers: pdRecord_(pd, "mime_headers") as
          Record<string, string> | undefined,
      })
      requestId = (await client.sendEmail(cfg.apiKey, body))?.request_id
    } else {
      // Email templates accept nested merge data, so `data` is passed through unflattened.
      const body: ZohoEmailTemplateRequest = compact_({
        ...common,
        ...this.templateFor_(n, pd, cfg.templates),
        merge_info: {
          ...(n.data ?? {}),
          ...(pdRecord_(pd, "merge_info") ?? {}),
        },
        attachments: optionalList_(attachments),
      })
      requestId = (await client.sendEmailTemplate(cfg.apiKey, body))?.request_id
    }

    this.logger_?.debug?.(
      `Zoho CPaaS email sent to ${to
        .map((t) => maskRecipient(t.address))
        .join(", ")} (request ${requestId ?? "n/a"})`
    )
    return { id: requestId }
  }

  /**
   * Sends a templated SMS. Zoho only allows pre-approved (DLT) templates.
   *
   * @param n - The notification; `to` is a phone number.
   * @param opts - Effective options; `opts.sms` is known to be complete.
   * @param client - API client for the effective region.
   * @returns `{ id }` with Zoho's `message_id`.
   * @throws MedusaError for a bad phone number or template; ZohoCpaasError from the API.
   */
  protected async sendSms_(
    n: SendDTO,
    opts: ZohoCpaasOptions,
    client: ZohoCpaasClient
  ): Promise<SendResult> {
    const cfg = opts.sms!
    const pd: ProviderData = n.provider_data ?? {}
    const to = this.phone_(n.to, opts)

    const response = await client.sendSms(
      cfg.apiKey,
      compact_({
        sender_key: pdString_(pd, "sender_key") ?? cfg.senderKey,
        to: [{ mobile_no: to }],
        ...this.templateFor_(n, pd, cfg.templates),
        merge_info: this.mergeInfo_(n, pd),
        client_reference: pdString_(pd, "client_reference"),
      })
    )
    this.logger_?.debug?.(
      `Zoho CPaaS SMS queued to ${maskRecipient(to)} (message ${
        response?.data?.message_id ?? "n/a"
      })`
    )
    return { id: response?.data?.message_id ?? response?.data?.request_id }
  }

  /**
   * Sends an approved WhatsApp template message.
   *
   * @param n - The notification; `to` is a phone number.
   * @param opts - Effective options; `opts.whatsapp` is known to be complete.
   * @param client - API client for the effective region.
   * @returns `{ id }` with Zoho's `message_id`.
   * @throws MedusaError for a bad phone number or template; ZohoCpaasError from the API.
   */
  protected async sendWhatsApp_(
    n: SendDTO,
    opts: ZohoCpaasOptions,
    client: ZohoCpaasClient
  ): Promise<SendResult> {
    const cfg = opts.whatsapp!
    const pd: ProviderData = n.provider_data ?? {}
    const to = this.phone_(n.to, opts)

    const response = await client.sendWhatsApp(
      cfg.apiKey,
      compact_({
        from: this.phone_(pdString_(pd, "from") ?? cfg.from, opts),
        to,
        ...this.templateFor_(n, pd, cfg.templates),
        merge_info: this.mergeInfo_(n, pd),
        agent_id: pdString_(pd, "agent_id") ?? cfg.agentId,
        client_reference: pdString_(pd, "client_reference"),
      })
    )
    this.logger_?.debug?.(
      `Zoho CPaaS WhatsApp queued to ${maskRecipient(to)} (message ${
        response?.data?.message_id ?? "n/a"
      })`
    )
    return { id: response?.data?.message_id ?? response?.data?.request_id }
  }

  // ---- helpers ------------------------------------------------------------------

  /**
   * Picks the Zoho template for a notification. `provider_data.template_key` /
   * `template_alias` win, then the channel's `templates` mapping, then the
   * template name itself.
   *
   * @param n - The notification.
   * @param pd - Its provider data.
   * @param map - The channel's template mapping.
   * @returns `{ template_key }` or `{ template_alias }`.
   * @throws MedusaError when no template can be determined.
   */
  protected templateFor_(
    n: SendDTO,
    pd: ProviderData,
    map?: Record<string, string>
  ): TemplateRef {
    const key = pdString_(pd, "template_key")
    if (key) return { template_key: key }
    const alias = pdString_(pd, "template_alias")
    if (alias) return { template_alias: alias }
    try {
      return resolveTemplate(n.template, map)
    } catch (e) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Zoho CPaaS: ${(e as Error).message}`
      )
    }
  }

  /**
   * Builds flat string merge variables for SMS/WhatsApp from `data`, with
   * `provider_data.merge_info` applied on top.
   *
   * @param n - The notification.
   * @param pd - Its provider data.
   * @returns The variables, or `undefined` when there are none (so the field is omitted).
   */
  protected mergeInfo_(
    n: SendDTO,
    pd: ProviderData
  ): Record<string, string> | undefined {
    const merged = {
      ...toMergeInfo(n.data ?? undefined),
      ...toMergeInfo(pdRecord_(pd, "merge_info")),
    }
    return Object.keys(merged).length ? merged : undefined
  }

  /**
   * Normalises a phone number, turning helper errors into Medusa validation errors.
   *
   * @param value - The number as given.
   * @param opts - Options carrying `defaultCountryCode`.
   * @returns The number in international format.
   * @throws MedusaError (`INVALID_DATA`) when the number can't be normalised.
   */
  protected phone_(
    value: string,
    opts: ZohoCpaasOptions = this.options_
  ): string {
    try {
      return normalizePhone(value, opts.defaultCountryCode)
    } catch (e) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Zoho CPaaS: ${(e as Error).message}`
      )
    }
  }

  /**
   * Converts a failure into what Medusa expects, logging Zoho errors with the
   * recipient masked.
   *
   * @param channel - The Zoho channel that failed.
   * @param n - The notification, for the masked recipient in the log line.
   * @param error - Whatever was thrown.
   * @returns The error to throw: MedusaErrors pass through; Zoho 400/422 become
   *   `INVALID_DATA`, other Zoho failures `UNEXPECTED_STATE`, with the original as `cause`.
   */
  protected toMedusaError_(
    channel: ZohoCpaasChannel,
    n: SendDTO,
    error: unknown
  ): Error {
    if (error instanceof MedusaError) {
      return error
    }
    if (error instanceof ZohoCpaasError) {
      this.logger_?.error?.(
        `Zoho CPaaS ${channel} send to ${maskRecipient(
          String(n.to ?? "")
        )} failed: ${error.message}`
      )
      const type =
        error.status === 400 || error.status === 422
          ? MedusaError.Types.INVALID_DATA
          : MedusaError.Types.UNEXPECTED_STATE
      const wrapped = new MedusaError(
        type,
        `Zoho CPaaS ${channel}: ${error.message}`
      )
      ;(wrapped as Error & { cause?: unknown }).cause = error
      return wrapped
    }
    return error instanceof Error ? error : new Error(String(error))
  }
}

/**
 * Describes what is missing for a channel to send.
 *
 * @param channel - The Zoho channel to check.
 * @param o - Options (static or effective).
 * @returns A human-readable problem, or `undefined` when the channel can send.
 */
function missingConfig_(
  channel: ZohoCpaasChannel,
  o: ZohoCpaasOptions
): string | undefined {
  switch (channel) {
    case "email": {
      if (!o.email) return "email is not configured."
      if (!o.email.apiKey) return "`email.apiKey` is required."
      if (!o.email.from) return "`email.from` is required."
      try {
        parseEmailAddress(o.email.from)
      } catch {
        return "`email.from` is not a valid email address."
      }
      return undefined
    }
    case "sms":
      if (!o.sms) return "sms is not configured."
      if (!o.sms.apiKey) return "`sms.apiKey` is required."
      if (!o.sms.senderKey) return "`sms.senderKey` is required."
      return undefined
    case "whatsapp":
      if (!o.whatsapp) return "whatsapp is not configured."
      if (!o.whatsapp.apiKey) return "`whatsapp.apiKey` is required."
      if (!o.whatsapp.from) return "`whatsapp.from` is required."
      return undefined
  }
}

/**
 * Reads a non-empty string from provider data.
 *
 * @param pd - The notification's provider data.
 * @param key - Field name.
 * @returns The string, or `undefined` when missing, empty or not a string.
 */
function pdString_(pd: ProviderData, key: string): string | undefined {
  const value = pd[key]
  return typeof value === "string" && value.trim() ? value : undefined
}

/**
 * Reads a boolean from provider data.
 *
 * @param pd - The notification's provider data.
 * @param key - Field name.
 * @returns The boolean, or `undefined` when missing or not a boolean.
 */
function pdBoolean_(pd: ProviderData, key: string): boolean | undefined {
  const value = pd[key]
  return typeof value === "boolean" ? value : undefined
}

/**
 * Reads a plain object from provider data.
 *
 * @param pd - The notification's provider data.
 * @param key - Field name.
 * @returns The object, or `undefined` when missing or not an object.
 */
function pdRecord_(
  pd: ProviderData,
  key: string
): Record<string, unknown> | undefined {
  const value = pd[key]
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/**
 * Wraps an address in Zoho's recipient shape.
 *
 * @param address - Parsed address.
 * @returns `{ email_address: address }`.
 */
function asRecipient_(address: EmailAddress): ZohoEmailRecipient {
  return { email_address: address }
}

/**
 * Turns an empty list into `undefined` so the field is left out of the request.
 *
 * @param list - Any list.
 * @returns The list, or `undefined` when it is empty.
 */
function optionalList_<T>(list: T[]): T[] | undefined {
  return list.length ? list : undefined
}

/**
 * Removes keys whose value is `undefined`, so they are not sent to Zoho
 * (some Zoho validators reject explicit nulls).
 *
 * @param obj - A request body.
 * @returns A copy without undefined values.
 */
function compact_<T extends object>(obj: T): T {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined)
  ) as T
}

/**
 * Splits Medusa attachments into regular attachments and inline images.
 *
 * @param attachments - Attachments from the notification (base64 content).
 * @param allowInline - Whether inline images are possible (raw emails only;
 *   the template endpoint has no `inline_images` field).
 * @returns Zoho-shaped `attachments` and `inlineImages`.
 */
function mapAttachments_(
  attachments: NotificationTypes.Attachment[],
  allowInline: boolean
): { attachments: ZohoEmailAttachment[]; inlineImages: ZohoInlineImage[] } {
  const out: ZohoEmailAttachment[] = []
  const inline: ZohoInlineImage[] = []

  // Each attachment becomes an inline image when it is marked inline and has an id
  // to reference as cid:<id>; otherwise it is attached as a regular file.
  for (const a of attachments) {
    const mime = a.content_type || "application/octet-stream"
    if (allowInline && a.disposition === "inline" && a.id) {
      inline.push({ cid: a.id, content: a.content, mime_type: mime })
    } else {
      out.push({ content: a.content, name: a.filename, mime_type: mime })
    }
  }
  return { attachments: out, inlineImages: inline }
}
