/**
 * Tests for the pure helpers: template references, email parsing, phone
 * normalisation, merge-variable flattening and log masking.
 */
import { describe, expect, it } from "vitest"

import {
  maskRecipient,
  normalizePhone,
  parseEmailAddress,
  parseEmailList,
  resolveTemplate,
  toMergeInfo,
} from "../lib/utils"

describe("resolveTemplate", () => {
  const uuid = "5f0c7b3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f"

  // Mapping lookup, explicit prefixes, and the UUID-means-key fallback.
  it("maps names and honours prefixes", () => {
    expect(resolveTemplate("a", { a: "key:K1" })).toEqual({
      template_key: "K1",
    })
    expect(resolveTemplate("a", { a: "alias:my-alias" })).toEqual({
      template_alias: "my-alias",
    })
    expect(resolveTemplate(uuid)).toEqual({ template_key: uuid })
    expect(resolveTemplate("order-placed")).toEqual({
      template_alias: "order-placed",
    })
  })

  // An empty template can't be sent, so it is rejected early.
  it("rejects empty templates", () => {
    expect(() => resolveTemplate("")).toThrow()
  })
})

describe("email addresses", () => {
  // Plain, quoted display name, and object forms all parse to { address, name? }.
  it("parses common forms", () => {
    expect(parseEmailAddress("a@b.co")).toEqual({ address: "a@b.co" })
    expect(parseEmailAddress('"Doe, Jane" <j@x.co>')).toEqual({
      address: "j@x.co",
      name: "Doe, Jane",
    })
    expect(parseEmailAddress({ address: " a@b.co " })).toEqual({
      address: "a@b.co",
    })
  })

  // Commas inside quoted names must not split the list.
  it("splits lists without breaking quoted names", () => {
    expect(parseEmailList('a@b.co; "Doe, Jane" <j@x.co>, c@d.co')).toEqual([
      { address: "a@b.co" },
      { address: "j@x.co", name: "Doe, Jane" },
      { address: "c@d.co" },
    ])
    expect(parseEmailList(undefined)).toEqual([])
  })
})

describe("normalizePhone", () => {
  // Spaces, dashes, "00" prefixes and trunk zeros are cleaned up.
  it("normalises to international format", () => {
    expect(normalizePhone("+91 98765 43210")).toBe("+919876543210")
    expect(normalizePhone("0091-98765-43210")).toBe("+919876543210")
    expect(normalizePhone("098765 43210", "+91")).toBe("+919876543210")
    expect(normalizePhone("(415) 555-0100", "1")).toBe("+14155550100")
  })

  // Missing country code, too short, or non-digits are errors.
  it("rejects invalid numbers", () => {
    expect(() => normalizePhone("12345")).toThrow(/country code/)
    expect(() => normalizePhone("+12")).toThrow(/valid/)
    expect(() => normalizePhone("+91abc")).toThrow(/valid/)
  })
})

describe("toMergeInfo", () => {
  // Every supported value type, nested objects as dot paths, unsupported ones dropped.
  it("flattens primitives and nested objects, skipping arrays and nulls", () => {
    const d = new Date("2026-01-02T03:04:05.000Z")
    expect(
      toMergeInfo({
        a: 1,
        b: true,
        c: "x",
        n: null,
        arr: [1],
        o: { p: { q: "deep" } },
        d,
      })
    ).toEqual({
      a: "1",
      b: "true",
      c: "x",
      "o.p.q": "deep",
      d: "2026-01-02T03:04:05.000Z",
    })
  })

  // Values nested deeper than three levels are not sent.
  it("stops at the max depth", () => {
    expect(toMergeInfo({ a: { b: { c: { d: "too deep" } } } })).toEqual({})
  })
})

describe("maskRecipient", () => {
  // Logs show enough to recognise a recipient without exposing it.
  it("masks emails and phones", () => {
    expect(maskRecipient("john@example.com")).toBe("jo***@example.com")
    expect(maskRecipient("+919876543210")).toBe("+91******3210")
  })
})
