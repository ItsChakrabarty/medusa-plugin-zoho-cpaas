/**
 * Shared test helpers. Zoho is mocked at the HTTP layer by replacing the global
 * `fetch`, so the tests cover the real request building and response parsing.
 */
import { vi } from "vitest"
import type { Logger } from "@medusajs/framework/types"

/** One request the code under test made, as seen by the mocked fetch. */
export interface RecordedCall {
  url: string
  method: string
  /** Header names lower-cased, as `Headers` normalises them. */
  headers: Record<string, string>
  /** Parsed JSON body, or `undefined` for requests without one. */
  body: Record<string, unknown> | undefined
}

/** A canned response for the mocked fetch. */
type Reply = {
  status?: number
  /** Objects are sent as JSON, strings as-is, `undefined` as an empty body. */
  body?: unknown
  headers?: Record<string, string>
}

/**
 * Replaces the global `fetch` with a mock that records every request and answers
 * with the given replies in order. The last reply repeats once the list runs out.
 *
 * @param replies - Responses to return, one per request.
 * @returns `calls` (recorded requests) and `fn` (the mock, for call counts).
 */
export function mockFetch(...replies: Reply[]) {
  const calls: RecordedCall[] = []
  let next = 0

  const fn = vi.fn(async (url: string | URL, init?: RequestInit) => {
    // Copy headers into a plain object; forEach visits each header once.
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value
    })
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    })

    // Take the next reply, or keep repeating the last one.
    const reply = replies[Math.min(next++, replies.length - 1)] ?? {}
    const body =
      reply.body === undefined
        ? ""
        : typeof reply.body === "string"
          ? reply.body
          : JSON.stringify(reply.body)
    return new Response(body, {
      status: reply.status ?? 200,
      headers: reply.headers,
    })
  })

  vi.stubGlobal("fetch", fn)
  return { calls, fn }
}

/** A Medusa logger whose methods are spies, so tests can assert on warnings. */
export const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
} as unknown as Logger &
  Record<"info" | "warn" | "error" | "debug", ReturnType<typeof vi.fn>>

/** Zoho's documented success response for `POST /v1.1/sms`. */
export const SMS_OK = {
  status: 200,
  body: {
    status: "success",
    data: {
      code: "MSG_101",
      message: "Message queued",
      message_id: "sms-msg-1",
      request_id: "r1",
    },
  },
}

/** Zoho's documented success response for `POST /v1.1/whatsapp`. */
export const WA_OK = {
  status: 200,
  body: {
    status: "success",
    data: {
      code: "MSG_101",
      message: "Message queued",
      message_id: "wa-msg-1",
      request_id: "r2",
    },
  },
}

/** Zoho's documented success response for `POST /v1.1/email` (201, request id only). */
export const EMAIL_OK = {
  status: 201,
  body: {
    data: [{ code: "EM_104", message: "Email request received" }],
    message: "OK",
    request_id: "email-req-1",
  },
}
