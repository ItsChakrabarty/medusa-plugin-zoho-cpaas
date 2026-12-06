/**
 * Pure helpers used by the notification provider: template references, email
 * address parsing, phone number normalisation, merge-variable flattening and
 * masking recipients for logs. None of them do I/O.
 */
import type { EmailAddress, EmailAddressInput } from "./types"

/** Matches a canonical UUID, which is the format of Zoho SMS/WhatsApp template keys. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Zoho template is addressed either by its key or by its alias, never both. */
export type TemplateRef = { template_key: string } | { template_alias: string }

/**
 * Turns a Medusa template name into a Zoho template reference.
 *
 * Resolution order:
 * 1. Look the name up in `map` (the channel's `templates` option); fall back to the name itself.
 * 2. A `key:` prefix means `template_key`, an `alias:` prefix means `template_alias`.
 * 3. Without a prefix, a UUID is treated as a key and anything else as an alias.
 *
 * @param name - The `template` field of the Medusa notification.
 * @param map - Optional mapping from Medusa template names to Zoho references.
 * @returns The reference to put in the request body.
 * @throws Error when the resulting reference is empty.
 */
export function resolveTemplate(
  name: string,
  map?: Record<string, string>
): TemplateRef {
  const ref = (map?.[name] ?? name ?? "").trim()
  if (!ref) {
    throw new Error("A template is required.")
  }
  // Explicit prefixes remove any guessing, e.g. "key:abc" or "alias:order-confirmation".
  const prefixed = /^(key|alias):(.+)$/i.exec(ref)
  if (prefixed) {
    const value = prefixed[2]!.trim()
    return prefixed[1]!.toLowerCase() === "key"
      ? { template_key: value }
      : { template_alias: value }
  }
  return UUID.test(ref) ? { template_key: ref } : { template_alias: ref }
}

/**
 * Parses one email address in any of the accepted forms.
 *
 * Accepts `a@b.com`, `Name <a@b.com>`, `"Doe, Jane" <j@x.com>` and `{ address, name }`.
 * It does not fully validate the address; Zoho does that and reports bad ones.
 *
 * @param input - The address as a string or object.
 * @returns `{ address, name? }`, trimmed.
 * @throws Error when the input is empty or an object without `address`.
 */
export function parseEmailAddress(input: EmailAddressInput): EmailAddress {
  if (typeof input !== "string") {
    if (!input?.address) {
      throw new Error("Email address object needs an `address`.")
    }
    return input.name
      ? { address: input.address.trim(), name: input.name }
      : { address: input.address.trim() }
  }
  // "Display Name <address>", where the display name may be quoted.
  const match = /^\s*"?([^"<]*?)"?\s*<\s*([^>\s]+)\s*>\s*$/.exec(input)
  if (match) {
    const name = match[1]!.trim()
    return name ? { address: match[2]!, name } : { address: match[2]! }
  }
  const address = input.trim()
  if (!address) {
    throw new Error("Email address is empty.")
  }
  return { address }
}

/**
 * Parses a list of addresses from whatever the caller provides.
 *
 * Accepts one address, a comma- or semicolon-separated string, an array of strings
 * or objects, or nothing at all.
 *
 * @param input - The value from `notification.to` or `provider_data.cc` / `bcc` / `reply_to`.
 * @returns Parsed addresses; an empty array when the input is empty.
 * @throws Error when one of the entries can't be parsed.
 */
export function parseEmailList(input: unknown): EmailAddress[] {
  if (input === undefined || input === null || input === "") {
    return []
  }
  const items: unknown[] = Array.isArray(input) ? input : [input]
  const out: EmailAddress[] = []

  // Each item is either a string (possibly holding several addresses) or an object.
  for (const item of items) {
    if (typeof item === "string") {
      // A string may hold "a@b.com, c@d.com"; parse each part on its own.
      for (const part of splitAddressList_(item)) {
        out.push(parseEmailAddress(part))
      }
    } else if (item && typeof item === "object") {
      out.push(parseEmailAddress(item as EmailAddress))
    }
  }
  return out
}

/**
 * Splits `"a@b.com; Doe, Jane <j@x.com>"` into individual addresses.
 *
 * A plain `split(",")` would break display names that contain commas, so this
 * walks the string and only splits on separators outside quotes and angle brackets.
 *
 * @param value - A string with one or more addresses.
 * @returns The trimmed, non-empty parts.
 */
function splitAddressList_(value: string): string[] {
  const parts: string[] = []
  let current = ""
  let inQuotes = false
  let inAngle = false

  // Walk character by character, tracking whether we are inside "..." or <...>;
  // a ',' or ';' outside both ends the current address.
  for (const ch of value) {
    if (ch === '"') inQuotes = !inQuotes
    if (ch === "<") inAngle = true
    if (ch === ">") inAngle = false
    if ((ch === "," || ch === ";") && !inQuotes && !inAngle) {
      if (current.trim()) parts.push(current.trim())
      current = ""
      continue
    }
    current += ch
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}

/** International (E.164) number: "+", a non-zero digit, 7 to 15 digits in total. */
const E164 = /^\+[1-9]\d{6,14}$/

/**
 * Normalises a phone number to international format, `+<country><number>`.
 *
 * Steps:
 * - Strips spaces, dashes, dots and brackets.
 * - Turns a leading `00` into `+`.
 * - Numbers without a country code get `defaultCountryCode`, with leading trunk zeros dropped.
 * - Checks the result against E.164.
 *
 * @param raw - The number as stored, e.g. `"098765 43210"` or `"+91 98765-43210"`.
 * @param defaultCountryCode - Code to add when the number has none, e.g. `"+91"` or `"91"`.
 * @returns The normalised number, e.g. `"+919876543210"`.
 * @throws Error when there is no country code and no default, or the result isn't valid.
 *   The message never contains the number, so it is safe to log.
 */
export function normalizePhone(
  raw: string,
  defaultCountryCode?: string
): string {
  let value = String(raw ?? "")
    .trim()
    .replace(/[\s\-().]/g, "")
  if (value.startsWith("00")) {
    value = `+${value.slice(2)}`
  }
  if (!value.startsWith("+")) {
    if (!defaultCountryCode) {
      throw new Error(
        "Phone number has no country code. Use international format (+<country><number>) or set `defaultCountryCode`."
      )
    }
    // Accept the default with or without "+", and drop the national trunk prefix "0".
    const cc = defaultCountryCode.trim().replace(/^\+?/, "+")
    value = `${cc}${value.replace(/^0+/, "")}`
  }
  if (!E164.test(value)) {
    throw new Error("Phone number is not a valid international number.")
  }
  return value
}

/**
 * Flattens notification data into string merge variables for SMS and WhatsApp
 * templates, which only accept flat string values.
 *
 * - Strings, numbers, booleans and bigints become strings.
 * - Dates become ISO strings.
 * - Nested objects become dot paths: `{ order: { id: 1 } }` turns into `{ "order.id": "1" }`.
 * - Arrays, `null` and `undefined` are skipped.
 * - Nesting deeper than `maxDepth` is dropped to keep payloads small.
 *
 * @param data - The notification's `data`, or `provider_data.merge_info`.
 * @param maxDepth - How many object levels to descend. Default 3.
 * @returns A flat `name → string` map (empty when there is nothing usable).
 */
export function toMergeInfo(
  data: Record<string, unknown> | null | undefined,
  maxDepth = 3
): Record<string, string> {
  const out: Record<string, string> = {}

  /**
   * Visits one value and writes it to `out` under `prefix`, recursing into objects.
   *
   * @param value - The value to visit.
   * @param prefix - Dot path of the value so far ("" at the top).
   * @param depth - How many object levels deep we are.
   */
  const walk = (value: unknown, prefix: string, depth: number): void => {
    if (value === null || value === undefined || Array.isArray(value)) {
      return
    }
    if (value instanceof Date) {
      out[prefix] = value.toISOString()
      return
    }
    if (typeof value === "object") {
      if (depth >= maxDepth) {
        return
      }
      // Descend into each property, extending the dot path with its key.
      for (const [key, child] of Object.entries(
        value as Record<string, unknown>
      )) {
        walk(child, prefix ? `${prefix}.${key}` : key, depth + 1)
      }
      return
    }
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "bigint"
    ) {
      out[prefix] = String(value)
    }
    // Functions and symbols fall through and are ignored.
  }

  if (data && typeof data === "object") {
    walk(data, "", 0)
  }
  return out
}

/**
 * Masks an email address or phone number so it can be written to logs.
 *
 * @param value - An email address or phone number.
 * @returns `jo***@example.com` for emails, `+91******3210` for numbers, or `***`
 *   for anything too short to mask meaningfully.
 */
export function maskRecipient(value: string): string {
  if (value.includes("@")) {
    const [user = "", domain = ""] = value.split("@")
    return `${user.slice(0, 2)}***@${domain}`
  }
  // Keep the first 3 and last 4 characters; star out everything in between.
  return value.length > 6
    ? `${value.slice(0, 3)}${"*".repeat(value.length - 7)}${value.slice(-4)}`
    : "***"
}
