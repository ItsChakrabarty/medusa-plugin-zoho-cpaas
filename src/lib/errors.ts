/**
 * Error type and error-body parsing for the Zoho CPaaS API.
 *
 * Zoho returns differently shaped error bodies per product (email vs SMS/WhatsApp
 * vs everything else). This file turns all of them into one `ZohoCpaasError` with
 * the same fields, so callers never have to know which shape they got.
 */

/** One entry of Zoho's `error.details` array: a specific reason for the failure. */
export interface ZohoErrorDetail {
  /** Specific code, e.g. `SMS_107` ("Invalid associated sender"). */
  code?: string
  /** Human-readable reason. */
  message?: string
  /** Request field the reason refers to, e.g. `sender_key`. */
  target?: string
  /** The value Zoho rejected, when it reports one. */
  target_value?: unknown
}

/**
 * A failed call to Zoho CPaaS.
 *
 * - `code` is Zoho's top-level code, e.g. `TM_4001` (access denied).
 * - `detailCode` is the more specific one, e.g. `SERR_157`, `SMS_107` or `SM_111`.
 *
 * `status` is the HTTP status, or `0` when no response arrived (network error or
 * timeout).
 *
 * @see https://www.zoho.com/cpaas/help/api/api-responses.html
 */
export class ZohoCpaasError extends Error {
  /** HTTP status, or 0 when the request never got a response. */
  readonly status: number
  /** Zoho's top-level error code, when the body had one. */
  readonly code?: string
  /** First specific code from `error.details`, when present. */
  readonly detailCode?: string
  /** Every detail entry Zoho returned. */
  readonly details: ZohoErrorDetail[]
  /** Zoho's request id; quote it to Zoho support. */
  readonly requestId?: string
  /** True for statuses that may succeed later (429, 502, 503, 504) and for timeouts. */
  readonly retryable: boolean

  /**
   * Builds the error. All fields except `message` and `status` are optional
   * because Zoho does not always send them.
   *
   * @param init - Error fields. `cause` keeps the original exception (e.g. a
   *   `TypeError` from `fetch`) for debugging.
   */
  constructor(init: {
    message: string
    status: number
    code?: string
    detailCode?: string
    details?: ZohoErrorDetail[]
    requestId?: string
    retryable?: boolean
    cause?: unknown
  }) {
    // Only pass `cause` when we have one, so `error.cause` stays undefined otherwise.
    super(
      init.message,
      init.cause === undefined ? undefined : { cause: init.cause }
    )
    this.name = "ZohoCpaasError"
    this.status = init.status
    this.code = init.code
    this.detailCode = init.detailCode
    this.details = init.details ?? []
    this.requestId = init.requestId
    this.retryable = init.retryable ?? false
  }
}

/** HTTP statuses that usually mean "try again later" rather than "your request is wrong". */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504])

/**
 * Tells whether a failed HTTP status is worth retrying.
 *
 * @param status - HTTP status code.
 * @returns `true` for 429 (rate limited) and 502/503/504 (gateway or upstream down).
 */
export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status)
}

/** A parsed JSON object whose shape we don't trust yet. */
type JsonObject = Record<string, unknown>

/**
 * Narrows an unknown value to a plain JSON object.
 *
 * @param value - Any value from a parsed response body.
 * @returns The value as an object, or `undefined` when it is not one.
 */
function asObject_(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined
}

/**
 * Narrows an unknown value to a non-empty string.
 *
 * @param value - Any value from a parsed response body.
 * @returns The string, or `undefined` for anything else (including `""`).
 */
function asString_(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

/**
 * Normalises any Zoho error body into a {@link ZohoCpaasError}.
 *
 * Zoho uses three envelopes:
 * - SMS / WhatsApp / Voice: `{ error: { code, message, details: [...] }, request_id? }`
 * - Email: `{ data: { error_code, message } | [{ code, message }], message: "error", request_id? }`
 * - Other modules: `{ error: { code, message }, status: "failure" }`
 *
 * Anything else (HTML from a proxy, an empty body) still produces a useful message.
 *
 * @param status - HTTP status of the response.
 * @param body - Parsed JSON body, or raw text when it wasn't JSON.
 * @returns The error to throw. Its message includes the codes and request id so
 *   logs are useful on their own, and never includes the API key.
 */
export function parseZohoError(status: number, body: unknown): ZohoCpaasError {
  const root = asObject_(body) ?? {}
  const error = asObject_(root.error)

  // Email puts its error in `data`, either as one object or as a one-element array.
  const data = Array.isArray(root.data)
    ? asObject_(root.data[0])
    : asObject_(root.data)

  // Keep only well-formed detail entries; Zoho occasionally sends nulls in arrays.
  const details: ZohoErrorDetail[] = Array.isArray(error?.details)
    ? error.details.filter(
        (d): d is ZohoErrorDetail => !!d && typeof d === "object"
      )
    : []

  const code =
    asString_(error?.code) ??
    asString_(data?.error_code) ??
    asString_(data?.code)
  const detailCode = asString_(details[0]?.code)
  const requestId =
    asString_(error?.request_id) ??
    asString_(root.request_id) ??
    asString_(data?.request_id)

  // Pick the most specific human-readable reason available. The top-level email
  // `message` is just "error"/"failure", so it is only used when it says more.
  const topMessage = asString_(root.message)
  const description =
    asString_(details[0]?.message) ??
    asString_(error?.message) ??
    asString_(data?.message) ??
    (topMessage && !["error", "failure"].includes(topMessage)
      ? topMessage
      : undefined) ??
    (typeof body === "string" && body.length > 0
      ? body.slice(0, 200)
      : `HTTP ${status}`)

  const codes = [code, detailCode].filter(Boolean).join("/")
  const message = `Zoho CPaaS request failed (${status}${
    codes ? ` ${codes}` : ""
  }): ${description}${requestId ? ` [request_id ${requestId}]` : ""}`

  return new ZohoCpaasError({
    message,
    status,
    code,
    detailCode,
    details,
    requestId,
    retryable: isRetryableStatus(status),
  })
}
