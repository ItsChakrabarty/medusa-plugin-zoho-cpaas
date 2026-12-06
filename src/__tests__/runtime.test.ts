/**
 * Tests for runtime configuration: credentials supplied by a resolver (e.g. from
 * admin settings), how they merge with static options, and caching.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  clearZohoCpaasConfigResolver,
  getZohoCpaasRuntimeConfig,
  invalidateZohoCpaasConfig,
  mergeZohoCpaasOptions,
  setZohoCpaasConfigResolver,
} from "../lib/runtime"
import { ZohoCpaasNotificationService } from "../providers/zoho-cpaas/service"
import type { ZohoCpaasOptions } from "../lib/types"
import { EMAIL_OK, SMS_OK, logger, mockFetch } from "./helpers"

/** Options with runtime config on and no static credentials at all. */
const dynamic: ZohoCpaasOptions = {
  channels: ["email", "sms", "whatsapp"],
  runtimeConfig: true,
  region: "in",
}

// The resolver is process-global, so clear it after every test.
afterEach(() => {
  clearZohoCpaasConfigResolver()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("validateOptions with runtimeConfig", () => {
  // Credentials may arrive later, so startup must not demand them.
  it("accepts channels without static credentials", () => {
    expect(() =>
      ZohoCpaasNotificationService.validateOptions(
        dynamic as Record<string, unknown>
      )
    ).not.toThrow()
  })

  // Structural mistakes are still caught at startup.
  it("still rejects unmapped channels", () => {
    expect(() =>
      ZohoCpaasNotificationService.validateOptions({
        ...dynamic,
        channels: ["push"],
      } as Record<string, unknown>)
    ).toThrow(/not mapped/)
  })
})

describe("sending with runtime credentials", () => {
  // The key and sender key come from the resolver, not from static options.
  it("uses credentials from the resolver", async () => {
    const { calls } = mockFetch(SMS_OK)
    setZohoCpaasConfigResolver(() => ({
      sms: { apiKey: "db-sms-key", senderKey: "db-sender" },
    }))
    const svc = new ZohoCpaasNotificationService({ logger }, dynamic)
    await svc.send({ to: "+919876543210", channel: "sms", template: "otp" })
    expect(calls[0]!.headers.authorization).toBe("Zoho-enczapikey db-sms-key")
    expect(calls[0]!.body?.sender_key).toBe("db-sender")
    expect(calls[0]!.url).toBe("https://cpaas.zoho.in/v1.1/sms")
  })

  // Runtime values win, empty runtime values don't erase static ones, and the
  // region change picks a different base URL.
  it("lets runtime values override static ones and region switch the base URL", async () => {
    const { calls } = mockFetch(EMAIL_OK)
    setZohoCpaasConfigResolver(async () => ({
      region: "eu",
      email: { apiKey: "db-key", from: "" },
    }))
    const svc = new ZohoCpaasNotificationService(
      { logger },
      { ...dynamic, email: { apiKey: "env-key", from: "env@shop.example" } }
    )
    await svc.send({
      to: "a@b.co",
      channel: "email",
      template: "t",
      content: { subject: "s", text: "t" },
    })
    expect(calls[0]!.url).toBe("https://cpaas.zoho.eu/v1.1/email")
    expect(calls[0]!.headers.authorization).toBe("Zoho-enczapikey db-key")
    expect(calls[0]!.body?.from).toEqual({ address: "env@shop.example" })
  })

  // With onUnconfigured "error" (the default), a channel without a key fails.
  it("fails clearly when a channel has no credentials", async () => {
    mockFetch(SMS_OK)
    const svc = new ZohoCpaasNotificationService({ logger }, dynamic)
    await expect(
      svc.send({ to: "+919876543210", channel: "sms", template: "otp" })
    ).rejects.toThrow(/sms is not configured/)
  })

  // With "skip", the notification is dropped with a warning and nothing is sent.
  it("skips instead of failing when onUnconfigured is skip", async () => {
    const { fn } = mockFetch(SMS_OK)
    const svc = new ZohoCpaasNotificationService(
      { logger },
      { ...dynamic, onUnconfigured: "skip" }
    )
    await expect(
      svc.send({ to: "+919876543210", channel: "whatsapp", template: "t" })
    ).resolves.toEqual({})
    expect(fn).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("skipped whatsapp")
    )
  })

  // enabled: false from the admin turns off even an env-configured channel.
  it("honours enabled: false from the resolver", async () => {
    mockFetch(SMS_OK)
    setZohoCpaasConfigResolver(() => ({ sms: { enabled: false } }))
    const svc = new ZohoCpaasNotificationService(
      { logger },
      { ...dynamic, sms: { apiKey: "env", senderKey: "env" } }
    )
    await expect(
      svc.send({ to: "+919876543210", channel: "sms", template: "otp" })
    ).rejects.toThrow(/not configured/)
  })
})

describe("resolver cache", () => {
  // Results are reused within the TTL until invalidated.
  it("caches until invalidated", async () => {
    let calls = 0
    setZohoCpaasConfigResolver(() => ({ defaultCountryCode: `+${++calls}` }), {
      ttlMs: 60_000,
    })
    expect((await getZohoCpaasRuntimeConfig())?.defaultCountryCode).toBe("+1")
    expect((await getZohoCpaasRuntimeConfig())?.defaultCountryCode).toBe("+1")
    invalidateZohoCpaasConfig()
    expect((await getZohoCpaasRuntimeConfig())?.defaultCountryCode).toBe("+2")
  })

  // A failing resolver falls back to the last good value.
  it("keeps the last good value if the resolver later throws", async () => {
    let fail = false
    setZohoCpaasConfigResolver(
      () => {
        if (fail) throw new Error("db down")
        return { region: "in" }
      },
      { ttlMs: 0 }
    )
    expect(await getZohoCpaasRuntimeConfig()).toEqual({ region: "in" })
    fail = true
    expect(await getZohoCpaasRuntimeConfig()).toEqual({ region: "in" })
  })

  // Template maps combine; other static fields survive.
  it("merges templates instead of replacing them", () => {
    const merged = mergeZohoCpaasOptions(
      { sms: { apiKey: "k", senderKey: "s", templates: { a: "alias:a" } } },
      { sms: { templates: { b: "alias:b" } } }
    )
    expect(merged.sms?.templates).toEqual({ a: "alias:a", b: "alias:b" })
    expect(merged.sms?.apiKey).toBe("k")
  })
})
