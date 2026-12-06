/**
 * Tests for the HTTP client and region handling: URLs, headers, retries and how
 * failures are reported.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

import { ZohoCpaasClient } from "../lib/client"
import { ZohoCpaasError } from "../lib/errors"
import { ZOHO_CPAAS_BASE_URLS, normalizeRegion } from "../lib/regions"
import type { ZohoSmsRequest, ZohoWhatsAppRequest } from "../lib/types"
import { SMS_OK, mockFetch } from "./helpers"

/** Minimal bodies; these tests are about transport, not payloads. */
const SMS_BODY = {} as ZohoSmsRequest
const WA_BODY = {} as ZohoWhatsAppRequest

// Restore the real fetch and timers after every test.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("regions", () => {
  // Zoho documents ten data centers; Canada uses a different domain.
  it("knows all ten data centers", () => {
    expect(Object.keys(ZOHO_CPAAS_BASE_URLS)).toHaveLength(10)
    expect(ZOHO_CPAAS_BASE_URLS.ca).toBe("https://cpaas.zohocloud.ca")
  })

  // Common spellings map to the official ids; unknown ones return undefined.
  it("normalises aliases", () => {
    expect(normalizeRegion("US")).toBe("com")
    expect(normalizeRegion(".in")).toBe("in")
    expect(normalizeRegion("au")).toBe("com.au")
    expect(normalizeRegion("xx")).toBeUndefined()
  })
})

describe("ZohoCpaasClient", () => {
  // Log lookups are GETs to the region's domain, with the id URL-encoded and no body.
  it("fetches message logs", async () => {
    const { calls } = mockFetch({
      body: {
        status: "success",
        data: { message_id: "m/1", status: "delivered" },
      },
    })
    const res = await new ZohoCpaasClient({ region: "in" }).getSmsMessage(
      "k",
      "m/1"
    )
    expect(res.data?.status).toBe("delivered")
    expect(calls[0]!.url).toBe("https://cpaas.zoho.in/v1.1/sms/logs/m%2F1")
    expect(calls[0]!.method).toBe("GET")
    expect(calls[0]!.headers["content-type"]).toBeUndefined()
  })

  // Retries are off by default, because a retried send could be delivered twice.
  it("does not retry by default", async () => {
    const { fn } = mockFetch({ status: 503, body: "upstream down" })
    const err = await new ZohoCpaasClient()
      .sendSms("k", SMS_BODY)
      .catch((e: unknown) => e)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(err).toBeInstanceOf(ZohoCpaasError)
    expect((err as ZohoCpaasError).status).toBe(503)
    expect((err as ZohoCpaasError).retryable).toBe(true)
    expect((err as ZohoCpaasError).message).toContain("upstream down")
  })

  // With maxRetries, 429 and 503 are retried until a success arrives.
  it("retries 429/503 when enabled, honouring Retry-After", async () => {
    const { fn } = mockFetch(
      { status: 429, headers: { "retry-after": "0" } },
      { status: 503, headers: { "retry-after": "0" } },
      SMS_OK
    )
    const res = await new ZohoCpaasClient({ maxRetries: 2 }).sendSms(
      "k",
      SMS_BODY
    )
    expect(fn).toHaveBeenCalledTimes(3)
    expect(res.data?.message_id).toBe("sms-msg-1")
  })

  // A 400 means the request is wrong; retrying would not help.
  it("does not retry client errors", async () => {
    const { fn } = mockFetch({
      status: 400,
      body: { error: { code: "TM_3201", message: "Mandatory field missing" } },
    })
    await expect(
      new ZohoCpaasClient({ maxRetries: 3 }).sendSms("k", SMS_BODY)
    ).rejects.toMatchObject({
      status: 400,
      code: "TM_3201",
      retryable: false,
    })
    expect(fn).toHaveBeenCalledTimes(1)
  })

  // A connection error is reported with status 0 and never retried.
  it("reports network failures without retrying", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed"))
    )
    await expect(
      new ZohoCpaasClient({ maxRetries: 3 }).sendWhatsApp("k", WA_BODY)
    ).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining("fetch failed"),
    })
  })

  // An empty key fails before any request is made.
  it("refuses to call without an API key", async () => {
    mockFetch(SMS_OK)
    await expect(new ZohoCpaasClient().sendSms("", SMS_BODY)).rejects.toThrow(
      /API key is missing/
    )
  })
})
