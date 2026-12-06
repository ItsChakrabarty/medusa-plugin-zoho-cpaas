/**
 * Public types of the package. There are two groups:
 * - Provider options, as written in `medusa-config.ts`.
 * - Request and response bodies of the Zoho CPaaS API, named after Zoho's own fields.
 */

/**
 * Zoho CPaaS data centers. The value is the domain suffix of your CPaaS account
 * (the part after `zoho.` in the URL you sign in at).
 *
 * @see https://www.zoho.com/cpaas/help/api/multiple-data-centers.html
 */
export type ZohoCpaasRegion =
  "com" | "eu" | "in" | "com.au" | "jp" | "ca" | "ae" | "sg" | "uk" | "sa"

/** The Zoho CPaaS products this provider can send through. */
export type ZohoCpaasChannel = "email" | "sms" | "whatsapp"

export interface EmailAddress {
  address: string
  name?: string
}

/** An address as a plain string (`a@b.com` or `Name <a@b.com>`) or an object. */
export type EmailAddressInput = string | EmailAddress

export interface ZohoCpaasEmailOptions {
  /** Email API key of the Agent (Agents → {agent} → SMTP/API → API Setup). */
  apiKey: string
  /** Default sender. Its domain must be verified for the Agent. */
  from: EmailAddressInput
  /** Default reply-to address(es). */
  replyTo?: EmailAddressInput | EmailAddressInput[]
  /** Verified bounce (Return-Path) address under the Agent's domain. */
  bounceAddress?: string
  trackOpens?: boolean
  trackClicks?: boolean
  /**
   * Maps Medusa template names to Zoho email templates, e.g.
   * `{ "order-placed": "alias:order-confirmation" }`. See "Templates" in the README.
   */
  templates?: Record<string, string>
}

export interface ZohoCpaasSmsOptions {
  /** SMS API key of the Agent. */
  apiKey: string
  /** Key of the approved SMS sender (sender ID) configured for the Agent. */
  senderKey: string
  /** Maps Medusa template names to Zoho SMS templates. */
  templates?: Record<string, string>
}

export interface ZohoCpaasWhatsAppOptions {
  /** WhatsApp API key of the Agent. */
  apiKey: string
  /** WhatsApp sender number connected to the Agent, with country code, e.g. `+919876543210`. */
  from: string
  /** Agent ID. Optional; Zoho defaults to the Agent the API key belongs to. */
  agentId?: string
  /** Maps Medusa template names to approved Zoho WhatsApp templates. */
  templates?: Record<string, string>
}

export interface ZohoCpaasOptions {
  /**
   * Medusa channels this provider handles. Set by Medusa's notification module;
   * each must map to a Zoho channel through `channelMap` (defaults: email, sms, whatsapp).
   */
  channels?: string[]
  /** Data center of your CPaaS account. Default `"com"`. SMS is only offered on `"in"`. */
  region?: ZohoCpaasRegion
  /** Overrides the region's base URL, e.g. for a proxy or a mock server in tests. */
  baseUrl?: string
  email?: ZohoCpaasEmailOptions
  sms?: ZohoCpaasSmsOptions
  whatsapp?: ZohoCpaasWhatsAppOptions
  /**
   * Maps a Medusa channel name to a Zoho channel, for when your app uses other names,
   * e.g. `{ "transactional-sms": "sms" }`. Merged over the defaults.
   */
  channelMap?: Record<string, ZohoCpaasChannel>
  /**
   * Country code (with `+`) to prepend to phone numbers that have none, e.g. `"+91"`.
   * Without it, numbers must already be in international format.
   */
  defaultCountryCode?: string
  /** Request timeout in milliseconds. Default 15000. */
  timeoutMs?: number
  /**
   * Retries for 429 and 502/503/504 responses. Default 0: Zoho has no idempotency key,
   * so a retried send can be delivered twice.
   */
  maxRetries?: number
  /**
   * Allow credentials to arrive at runtime through `setZohoCpaasConfigResolver` (e.g. keys an
   * operator saves in the admin). Static channel options then become optional at startup and
   * are checked at send time instead.
   */
  runtimeConfig?: boolean
  /**
   * What to do when a notification arrives for a channel that has no credentials yet:
   * `"error"` (default) fails the notification, `"skip"` logs a warning and drops it.
   */
  onUnconfigured?: "error" | "skip"
}

// ---- Zoho API payloads -----------------------------------------------------------

export interface ZohoEmailRecipient {
  email_address: EmailAddress
}

export interface ZohoEmailAttachment {
  /** Base64 content. Mutually exclusive with `file_cache_key`. */
  content?: string
  file_cache_key?: string
  name?: string
  mime_type?: string
}

export interface ZohoInlineImage extends ZohoEmailAttachment {
  cid: string
}

interface ZohoEmailCommon {
  from: EmailAddress
  to?: ZohoEmailRecipient[]
  cc?: ZohoEmailRecipient[]
  bcc?: ZohoEmailRecipient[]
  reply_to?: EmailAddress[]
  bounce_address?: string
  attachments?: ZohoEmailAttachment[]
  track_opens?: boolean
  track_clicks?: boolean
  client_reference?: string
}

/** Body of `POST /v1.1/email`. */
export interface ZohoEmailRequest extends ZohoEmailCommon {
  subject: string
  htmlbody?: string
  textbody?: string
  inline_images?: ZohoInlineImage[]
  mime_headers?: Record<string, string>
}

/** Body of `POST /v1.1/email/template`. Exactly one of `template_key` / `template_alias`. */
export interface ZohoEmailTemplateRequest extends ZohoEmailCommon {
  template_key?: string
  template_alias?: string
  merge_info?: Record<string, unknown>
}

export interface ZohoEmailResponse {
  data?: Array<{ code?: string; message?: string; additional_info?: unknown }>
  message?: string
  request_id?: string
}

/** Body of `POST /v1.1/sms`. SMS is template-only. */
export interface ZohoSmsRequest {
  sender_key: string
  to: Array<{ mobile_no: string }>
  template_key?: string
  template_alias?: string
  merge_info?: Record<string, string>
  client_reference?: string
}

/** Body of `POST /v1.1/whatsapp`. WhatsApp is template-only. */
export interface ZohoWhatsAppRequest {
  from: string
  to: string
  template_key?: string
  template_alias?: string
  merge_info?: Record<string, string>
  agent_id?: string
  client_reference?: string
}

export interface ZohoMessageResponse {
  status?: string
  data?: {
    code?: string
    message?: string
    message_id?: string
    request_id?: string
  }
}

export type ZohoMessageStatus =
  | "delivered"
  | "read"
  | "sent"
  | "undelivered"
  | "failed"
  | "process_failed"
  | (string & {})

/** Response of `GET /v1.1/{sms|whatsapp}/logs/{message_id}` (common fields). */
export interface ZohoMessageLogResponse {
  status?: string
  data?: {
    message_id?: string
    request_id?: string
    client_reference?: string
    template_key?: string
    template_name?: string
    to?: string
    from?: string
    status?: ZohoMessageStatus
    process_state?: string
    request_time?: string
    error_message?: { code?: string; message?: string }
    content?: { body_text?: string; [key: string]: unknown }
    events?: Array<{
      event_name?: string
      event_time?: string
      status?: string
      [key: string]: unknown
    }>
    [key: string]: unknown
  }
}
