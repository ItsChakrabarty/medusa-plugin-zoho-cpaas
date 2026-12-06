/**
 * Tests for the notification provider: option validation, and the exact request
 * each channel sends to Zoho for a given Medusa notification.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { MedusaError } from "@medusajs/framework/utils"

import { ZohoCpaasNotificationService } from "../providers/zoho-cpaas/service"
import type { ZohoCpaasOptions } from "../lib/types"
import { EMAIL_OK, SMS_OK, WA_OK, logger, mockFetch } from "./helpers"

/** A UUID-shaped Zoho template key. */
const UUID = "5f0c7b3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f"

/** A complete configuration with all three channels, in the India data center. */
const options: ZohoCpaasOptions = {
  channels: ["email", "sms", "whatsapp"],
  region: "in",
  defaultCountryCode: "+91",
  email: {
    apiKey: "email-key",
    from: "Marketplace <noreply@shop.example>",
    templates: { "order-placed": "alias:order-confirmation" },
  },
  sms: { apiKey: "sms-key", senderKey: "sender-1", templates: { otp: UUID } },
  whatsapp: {
    apiKey: "wa-key",
    from: "+919000000001",
    templates: { "order-shipped": "key:wa-tpl-key" },
  },
}

/**
 * Creates a provider the way Medusa would.
 *
 * @param o - Provider options; defaults to the full configuration above.
 * @returns A provider instance using the spy logger.
 */
const make = (o: ZohoCpaasOptions = options) =>
  new ZohoCpaasNotificationService({ logger }, o)

/**
 * Runs the static validator the way Medusa does at startup.
 *
 * @param o - Options to validate.
 * @returns A thunk for `expect(...).toThrow()`.
 */
const validate = (o: Partial<ZohoCpaasOptions>) => () =>
  ZohoCpaasNotificationService.validateOptions(o as Record<string, unknown>)

// Restore the real fetch and reset spy call counts after every test.
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("validateOptions", () => {
  // The full configuration is valid.
  it("accepts a full configuration", () => {
    expect(validate(options)).not.toThrow()
  })

  // Without runtime config, at least one channel must be configured.
  it("requires at least one channel config", () => {
    expect(validate({ channels: ["email"] })).toThrow(/at least one/)
  })

  // Routing "sms" here while only email is configured is a startup error.
  it("rejects a Medusa channel whose Zoho channel is not configured", () => {
    expect(validate({ channels: ["sms"], email: options.email })).toThrow(
      /needs the `sms` options/
    )
  })

  // Custom Medusa channel names need an explicit channelMap entry.
  it("rejects unknown channels unless mapped", () => {
    expect(validate({ channels: ["otp-sms"], sms: options.sms })).toThrow(
      /not mapped/
    )
    expect(
      validate({
        channels: ["otp-sms"],
        sms: options.sms,
        channelMap: { "otp-sms": "sms" },
      })
    ).not.toThrow()
  })

  // Typos in region and empty keys are caught at startup.
  it("rejects unknown regions and missing keys", () => {
    expect(
      validate({ ...options, region: "mars" as ZohoCpaasOptions["region"] })
    ).toThrow(/unknown region/)
    expect(validate({ email: { apiKey: "", from: "a@b.c" } })).toThrow(
      /email.apiKey/
    )
    expect(validate({ sms: { apiKey: "k", senderKey: "" } })).toThrow(
      /senderKey/
    )
  })

  // Medusa expects validation failures as MedusaError INVALID_DATA.
  it("throws MedusaError INVALID_DATA", () => {
    expect.assertions(2)
    try {
      ZohoCpaasNotificationService.validateOptions({})
    } catch (e) {
      expect(e).toBeInstanceOf(MedusaError)
      expect((e as MedusaError).type).toBe(MedusaError.Types.INVALID_DATA)
    }
  })
})

describe("email", () => {
  // Mercur's seller invitation carries ready-made HTML, so it goes to /email as-is.
  it("sends raw HTML when content is given (Mercur seller invitation)", async () => {
    const { calls } = mockFetch(EMAIL_OK)
    const result = await make().send({
      to: "seller@example.com",
      channel: "email",
      template: "newSellerInvitation",
      data: { email: "seller@example.com" },
      content: { subject: "You've been invited", html: "<p>Hi</p>" },
    })

    expect(result).toEqual({ id: "email-req-1" })
    expect(calls).toHaveLength(1)
    const call = calls[0]!
    expect(call.url).toBe("https://cpaas.zoho.in/v1.1/email")
    expect(call.method).toBe("POST")
    expect(call.headers.authorization).toBe("Zoho-enczapikey email-key")
    expect(call.headers["content-type"]).toBe("application/json")
    expect(call.body).toEqual({
      from: { address: "noreply@shop.example", name: "Marketplace" },
      to: [{ email_address: { address: "seller@example.com" } }],
      subject: "You've been invited",
      htmlbody: "<p>Hi</p>",
    })
  })

  // Without content, the mapped Zoho template is used and data becomes merge_info.
  it("uses the template endpoint with merge_info when there is no content", async () => {
    const { calls } = mockFetch(EMAIL_OK)
    await make().send({
      to: "buyer@example.com",
      channel: "email",
      template: "order-placed",
      data: { order: { display_id: 1001 }, name: "Asha" },
      provider_data: {
        cc: "ops@shop.example",
        client_reference: "order_1",
        merge_info: { name: "Asha K" },
      },
    })

    const call = calls[0]!
    expect(call.url).toBe("https://cpaas.zoho.in/v1.1/email/template")
    expect(call.body).toEqual({
      from: { address: "noreply@shop.example", name: "Marketplace" },
      to: [{ email_address: { address: "buyer@example.com" } }],
      cc: [{ email_address: { address: "ops@shop.example" } }],
      client_reference: "order_1",
      template_alias: "order-confirmation",
      merge_info: { order: { display_id: 1001 }, name: "Asha K" },
    })
  })

  // Regular files become attachments; inline images with an id become cid images.
  it("maps attachments and inline images", async () => {
    const { calls } = mockFetch(EMAIL_OK)
    await make().send({
      to: "a@b.co",
      channel: "email",
      template: "x",
      content: { subject: "S", html: '<img src="cid:logo">' },
      attachments: [
        {
          content: "UERG",
          filename: "invoice.pdf",
          content_type: "application/pdf",
        },
        {
          content: "UE5H",
          filename: "logo.png",
          content_type: "image/png",
          disposition: "inline",
          id: "logo",
        },
      ],
    })
    expect(calls[0]!.body?.attachments).toEqual([
      { content: "UERG", name: "invoice.pdf", mime_type: "application/pdf" },
    ])
    expect(calls[0]!.body?.inline_images).toEqual([
      { cid: "logo", content: "UE5H", mime_type: "image/png" },
    ])
  })

  // An explicit template in provider_data wins over content.
  it("lets provider_data force a template even when content exists", async () => {
    const { calls } = mockFetch(EMAIL_OK)
    await make().send({
      to: "a@b.co",
      channel: "email",
      template: "ignored",
      content: { subject: "S", html: "<p/>" },
      provider_data: { template_key: "tk-1" },
    })
    expect(calls[0]!.url).toMatch(/\/email\/template$/)
    expect(calls[0]!.body?.template_key).toBe("tk-1")
  })

  // Zoho requires a subject for raw emails, so its absence fails before the request.
  it("requires a subject for raw emails", async () => {
    mockFetch(EMAIL_OK)
    await expect(
      make().send({
        to: "a@b.co",
        channel: "email",
        template: "x",
        content: { html: "<p/>" },
      })
    ).rejects.toThrow(/subject/)
  })

  // Zoho errors surface with their codes and request id, never with the API key.
  it("surfaces Zoho email errors with codes, as MedusaError", async () => {
    mockFetch({
      status: 400,
      body: {
        data: {
          error_code: "TM_4001",
          message: "Sender address domain is not verified",
        },
        message: "error",
        request_id: "rq9",
      },
    })
    const err = (await make()
      .send({
        to: "a@b.co",
        channel: "email",
        template: "x",
        content: { subject: "S", text: "t" },
      })
      .catch((e: unknown) => e)) as MedusaError
    expect(err).toBeInstanceOf(MedusaError)
    expect(err.message).toContain("TM_4001")
    expect(err.message).toContain("rq9")
    expect(err.message).not.toContain("email-key")
  })
})

describe("sms", () => {
  // Phone normalised, template key from the map, data flattened to strings.
  it("sends a templated SMS with flattened merge_info and returns the message id", async () => {
    const { calls } = mockFetch(SMS_OK)
    const result = await make().send({
      to: "098765 43210",
      channel: "sms",
      template: "otp",
      data: {
        otp: 482913,
        customer: { first_name: "Ravi" },
        items: [1, 2],
        skip: null,
      },
    })

    expect(result).toEqual({ id: "sms-msg-1" })
    const call = calls[0]!
    expect(call.url).toBe("https://cpaas.zoho.in/v1.1/sms")
    expect(call.headers.authorization).toBe("Zoho-enczapikey sms-key")
    expect(call.body).toEqual({
      sender_key: "sender-1",
      to: [{ mobile_no: "+919876543210" }],
      template_key: UUID,
      merge_info: { otp: "482913", "customer.first_name": "Ravi" },
    })
  })

  // Unmapped names pass through as aliases; no data means no merge_info field.
  it("treats unmapped template names as aliases", async () => {
    const { calls } = mockFetch(SMS_OK)
    await make().send({
      to: "+14155550100",
      channel: "sms",
      template: "delivery-update",
    })
    expect(calls[0]!.body?.template_alias).toBe("delivery-update")
    expect(calls[0]!.body?.merge_info).toBeUndefined()
  })

  // Without a default country code, a local number can't be sent.
  it("rejects numbers without a country code when no default is set", async () => {
    mockFetch(SMS_OK)
    const svc = make({ ...options, defaultCountryCode: undefined })
    await expect(
      svc.send({ to: "9876543210", channel: "sms", template: "otp" })
    ).rejects.toThrow(/country code/)
  })

  // SMS error envelopes show both the top-level and the detail code.
  it("surfaces SMS error envelopes", async () => {
    mockFetch({
      status: 401,
      body: {
        error: {
          code: "TM_4001",
          message: "Access denied",
          details: [
            {
              code: "SMS_107",
              message: "Invalid associated sender",
              target: "sender_key",
            },
          ],
        },
      },
    })
    await expect(
      make().send({ to: "+919876543210", channel: "sms", template: "otp" })
    ).rejects.toThrow(/TM_4001\/SMS_107.*Invalid associated sender/)
  })
})

describe("whatsapp", () => {
  // Sender from options, template key from the map, client_reference passed through.
  it("sends an approved template message", async () => {
    const { calls } = mockFetch(WA_OK)
    const result = await make().send({
      to: "+91 98765-43210",
      channel: "whatsapp",
      template: "order-shipped",
      data: { tracking: "AWB123" },
      provider_data: { client_reference: "ful_1" },
    })

    expect(result).toEqual({ id: "wa-msg-1" })
    const call = calls[0]!
    expect(call.url).toBe("https://cpaas.zoho.in/v1.1/whatsapp")
    expect(call.headers.authorization).toBe("Zoho-enczapikey wa-key")
    expect(call.body).toEqual({
      from: "+919000000001",
      to: "+919876543210",
      template_key: "wa-tpl-key",
      merge_info: { tracking: "AWB123" },
      client_reference: "ful_1",
    })
  })
})

describe("routing", () => {
  // A custom Medusa channel name reaches the right Zoho endpoint via channelMap.
  it("routes custom Medusa channel names through channelMap", async () => {
    const { calls } = mockFetch(SMS_OK)
    await make({ ...options, channelMap: { "otp-sms": "sms" } }).send({
      to: "+919876543210",
      channel: "otp-sms",
      template: "otp",
    })
    expect(calls[0]!.url).toMatch(/\/v1\.1\/sms$/)
  })

  // Channels the provider doesn't know fail clearly.
  it("fails clearly for unmapped channels", async () => {
    await expect(
      make().send({ to: "x", channel: "push", template: "t" })
    ).rejects.toThrow(/not mapped/)
  })

  // No region means the US data center; baseUrl overrides the region entirely.
  it("defaults to the .com data center and honours baseUrl", async () => {
    const { calls } = mockFetch(EMAIL_OK)
    const base = { email: options.email!, channels: ["email"] }
    await make(base).send({
      to: "a@b.co",
      channel: "email",
      template: "t",
      content: { subject: "s", text: "t" },
    })
    await make({ ...base, baseUrl: "http://localhost:4010/" }).send({
      to: "a@b.co",
      channel: "email",
      template: "t",
      content: { subject: "s", text: "t" },
    })
    expect(calls[0]!.url).toBe("https://cpaas.zoho.com/v1.1/email")
    expect(calls[1]!.url).toBe("http://localhost:4010/v1.1/email")
  })

  // SMS outside the India data center gets a startup warning.
  it("warns when SMS is configured outside the IN data center", () => {
    make({ ...options, region: "com" })
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("IN data center")
    )
  })
})
