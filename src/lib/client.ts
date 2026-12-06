/**
 * A small typed HTTP client for the Zoho CPaaS REST API.
 *
 * It covers the calls a notification provider needs (send email, SMS and WhatsApp)
 * plus the delivery-status lookups. It has no dependencies beyond the global `fetch`
 * (Node 18+).
 */
import { ZohoCpaasError, isRetryableStatus, parseZohoError } from "./errors"
import { resolveBaseUrl } from "./regions"
import type {
  ZohoCpaasRegion,
  ZohoEmailRequest,
  ZohoEmailResponse,
  ZohoEmailTemplateRequest,
  ZohoMessageLogResponse,
  ZohoMessageResponse,
  ZohoSmsRequest,
  ZohoWhatsAppRequest,
} from "./types"

/** API version path segment used by every endpoint, e.g. `/v1.1/sms`. */
export const ZOHO_CPAAS_API_VERSION = "v1.1"

/** Settings for {@link ZohoCpaasClient}. All are optional. */
export interface ZohoCpaasClientConfig {
  /** Data center of the account. Default `"com"`. */
  region?: ZohoCpaasRegion
  /** Explicit API origin; overrides `region` (proxies, mock servers in tests). */
  baseUrl?: string
  /** Per-request timeout. Default 15000 ms. */
  timeoutMs?: number
  /** Retries on 429 / 502 / 503 / 504. Default 0 (see the README for why). */
  maxRetries?: number
  /** Custom fetch implementation (tests, proxies). Defaults to the global fetch. */
  fetch?: typeof fetch
}

/**
 * Typed client for the Zoho CPaaS REST API (email, SMS, WhatsApp).
 *
 * Every call takes the API key as an argument instead of holding one, because Zoho
 * issues a separate key per channel, and one client instance serves all channels.
 */
export class ZohoCpaasClient {
  /** Resolved API origin, e.g. `https://cpaas.zoho.in`. */
  readonly baseUrl: string
  /** Request timeout in milliseconds. */
  protected readonly timeoutMs_: number
  /** How many times a retryable failure is retried. */
  protected readonly maxRetries_: number
  /** The fetch function used for every request. */
  protected readonly fetch_: typeof fetch

  /**
   * Creates a client.
   *
   * @param config - Region or base URL, timeout, retries and an optional fetch.
   * @throws Error when there is no global `fetch` and none was passed in.
   */
  constructor(config: ZohoCpaasClientConfig = {}) {
    this.baseUrl = resolveBaseUrl(config.region, config.baseUrl)
    this.timeoutMs_ = config.timeoutMs ?? 15_000
    // Negative or fractional retry counts make no sense; clamp to a whole number >= 0.
    this.maxRetries_ = Math.max(0, Math.floor(config.maxRetries ?? 0))

    const fetchImpl = config.fetch ?? globalThis.fetch
    if (typeof fetchImpl !== "function") {
      throw new Error(
        "Zoho CPaaS client needs a global fetch (Node 18+) or a `fetch` option."
      )
    }
    this.fetch_ = fetchImpl
  }

  /**
   * Sends an email with your own subject and body (`POST /v1.1/email`).
   *
   * @param apiKey - The Agent's email API key.
   * @param body - Sender, recipients, subject, HTML/text body and optional extras.
   * @returns Zoho's acknowledgement. It contains `request_id`, not a message id.
   * @throws {@link ZohoCpaasError} when Zoho rejects the request.
   */
  sendEmail(
    apiKey: string,
    body: ZohoEmailRequest
  ): Promise<ZohoEmailResponse> {
    return this.request_("POST", "/email", apiKey, body)
  }

  /**
   * Sends an email built from a template stored in Zoho (`POST /v1.1/email/template`).
   *
   * @param apiKey - The Agent's email API key.
   * @param body - Sender, recipients, `template_key` or `template_alias`, and `merge_info`.
   * @returns Zoho's acknowledgement with `request_id`.
   * @throws {@link ZohoCpaasError} when Zoho rejects the request.
   */
  sendEmailTemplate(
    apiKey: string,
    body: ZohoEmailTemplateRequest
  ): Promise<ZohoEmailResponse> {
    return this.request_("POST", "/email/template", apiKey, body)
  }

  /**
   * Sends a templated SMS (`POST /v1.1/sms`). SMS is only offered in the India data center.
   *
   * @param apiKey - The Agent's SMS API key.
   * @param body - Sender key, one recipient, template reference and merge variables.
   * @returns Zoho's acknowledgement; `data.message_id` identifies the message.
   * @throws {@link ZohoCpaasError} when Zoho rejects the request.
   */
  sendSms(apiKey: string, body: ZohoSmsRequest): Promise<ZohoMessageResponse> {
    return this.request_("POST", "/sms", apiKey, body)
  }

  /**
   * Sends an approved WhatsApp template message (`POST /v1.1/whatsapp`).
   *
   * @param apiKey - The Agent's WhatsApp API key.
   * @param body - Sender number, recipient, template reference and merge variables.
   * @returns Zoho's acknowledgement; `data.message_id` identifies the message.
   * @throws {@link ZohoCpaasError} when Zoho rejects the request.
   */
  sendWhatsApp(
    apiKey: string,
    body: ZohoWhatsAppRequest
  ): Promise<ZohoMessageResponse> {
    return this.request_("POST", "/whatsapp", apiKey, body)
  }

  /**
   * Looks up the delivery status and event history of an SMS
   * (`GET /v1.1/sms/logs/{message_id}`).
   *
   * @param apiKey - The Agent's SMS API key.
   * @param messageId - `data.message_id` from {@link sendSms}.
   * @returns The log entry; `data.status` is e.g. `delivered` or `failed`.
   * @throws {@link ZohoCpaasError} when the id is unknown or the key is wrong.
   */
  getSmsMessage(
    apiKey: string,
    messageId: string
  ): Promise<ZohoMessageLogResponse> {
    return this.request_(
      "GET",
      `/sms/logs/${encodeURIComponent(messageId)}`,
      apiKey
    )
  }

  /**
   * Looks up the delivery status and event history of a WhatsApp message
   * (`GET /v1.1/whatsapp/logs/{message_id}`).
   *
   * @param apiKey - The Agent's WhatsApp API key.
   * @param messageId - `data.message_id` from {@link sendWhatsApp}.
   * @returns The log entry; `data.status` includes `read` for WhatsApp.
   * @throws {@link ZohoCpaasError} when the id is unknown or the key is wrong.
   */
  getWhatsAppMessage(
    apiKey: string,
    messageId: string
  ): Promise<ZohoMessageLogResponse> {
    return this.request_(
      "GET",
      `/whatsapp/logs/${encodeURIComponent(messageId)}`,
      apiKey
    )
  }

  /**
   * Performs one API call, with timeout, optional retries and error normalisation.
   *
   * Network failures and timeouts are never retried: the request may already have
   * reached Zoho, and Zoho has no idempotency key, so a retry could send twice.
   *
   * @param method - HTTP method; Zoho only needs GET and POST here.
   * @param path - Path after the version, e.g. `/sms`.
   * @param apiKey - Channel API key, sent as `Authorization: Zoho-enczapikey <key>`.
   * @param body - JSON body for POST requests.
   * @returns The parsed JSON response.
   * @throws {@link ZohoCpaasError} on a missing key, network error, timeout or error status.
   */
  protected async request_<T>(
    method: "GET" | "POST",
    path: string,
    apiKey: string,
    body?: unknown
  ): Promise<T> {
    if (!apiKey) {
      throw new ZohoCpaasError({
        message: "Zoho CPaaS API key is missing.",
        status: 0,
      })
    }
    const url = `${this.baseUrl}/${ZOHO_CPAAS_API_VERSION}${path}`

    // Attempt loop: runs once, plus up to `maxRetries_` more times, but only when
    // Zoho answers with a retryable status. Every other outcome returns or throws.
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await this.fetch_(url, {
          method,
          headers: {
            Authorization: `Zoho-enczapikey ${apiKey}`,
            Accept: "application/json",
            // Only declare a JSON body when there is one (GET requests have none).
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs_),
        })
      } catch (cause) {
        // fetch rejects on DNS/TLS/connection errors and when the timeout aborts.
        const timedOut =
          cause instanceof Error &&
          (cause.name === "TimeoutError" || cause.name === "AbortError")
        throw new ZohoCpaasError({
          message: timedOut
            ? `Zoho CPaaS request timed out after ${this.timeoutMs_} ms (${method} ${path}). It may still have been delivered.`
            : `Zoho CPaaS request failed before a response (${method} ${path}): ${
                cause instanceof Error ? cause.message : String(cause)
              }`,
          status: 0,
          retryable: timedOut,
          cause,
        })
      }

      const parsed = await readBody_(res)
      if (res.ok) {
        return parsed as T
      }

      // Retry only statuses that mean "busy or temporarily down", and only while
      // attempts remain; wait as Zoho asks (Retry-After) or back off exponentially.
      if (isRetryableStatus(res.status) && attempt < this.maxRetries_) {
        await sleep_(retryDelayMs_(res, attempt))
        continue
      }
      throw parseZohoError(res.status, parsed)
    }
  }
}

/**
 * Reads a response body as JSON, falling back to the raw text.
 *
 * Zoho normally answers with JSON, but proxies and outages can return HTML or
 * nothing at all; the text is kept so the error message can show it.
 *
 * @param res - The fetch response.
 * @returns Parsed JSON, the raw text, or `{}` for an empty body.
 */
async function readBody_(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) {
    return {}
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/**
 * Works out how long to wait before the next retry.
 *
 * @param res - The failed response; its `Retry-After` header (seconds) wins when valid.
 * @param attempt - Zero-based number of the attempt that just failed.
 * @returns Milliseconds to wait: Retry-After capped at 30 s, otherwise
 *   500 ms, 1 s, 2 s, ... capped at 8 s.
 */
function retryDelayMs_(res: Response, attempt: number): number {
  const header = res.headers.get("retry-after")
  const seconds = header ? Number(header) : NaN
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 30_000)
  }
  return Math.min(500 * 2 ** attempt, 8_000)
}

/**
 * Waits for the given time.
 *
 * @param ms - Milliseconds to wait.
 * @returns A promise that resolves after `ms`.
 */
function sleep_(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
