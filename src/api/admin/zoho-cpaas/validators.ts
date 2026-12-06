/**
 * Request validation for the Zoho CPaaS admin routes. Applied in
 * `src/api/middlewares.ts` with `validateAndTransformBody`, so handlers receive
 * typed, already-validated `req.validatedBody`.
 */
import { z } from "@medusajs/framework/zod"

/** Zoho CPaaS data centers, as accepted by the provider's `region` option. */
const REGIONS = [
  "com",
  "eu",
  "in",
  "com.au",
  "jp",
  "ca",
  "ae",
  "sg",
  "uk",
  "sa",
] as const

/**
 * API key field. Blank means "keep the saved key": the admin never receives the
 * stored key, so it can't send it back, and an empty field must not erase it.
 */
const apiKey = z
  .string()
  .max(1000)
  .optional()
  .transform((value) => (value && value.trim() ? value.trim() : undefined))

/**
 * Optional, clearable text field (`null` or `""` clears it).
 *
 * @param max - Maximum length.
 * @returns The Zod schema.
 */
const text = (max: number) => z.string().max(max).nullable().optional()

/** Medusa template name → Zoho template reference (`key:...` / `alias:...`). */
const templates = z
  .record(z.string().min(1).max(200), z.string().min(1).max(500))
  .optional()

/** Fields every channel has. */
const channel = {
  enabled: z.boolean().optional(),
  api_key: apiKey,
  clear_api_key: z.boolean().optional(),
  templates,
}

/** Body of `POST /admin/zoho-cpaas/settings`. Every field is optional: omitted means "keep". */
export const AdminUpdateZohoCpaasSettings = z.object({
  region: z.enum(REGIONS).optional(),
  default_country_code: z
    .string()
    .regex(/^(\+?[1-9]\d{0,3})?$/, "Use a country code like +91")
    .nullable()
    .optional(),
  email: z
    .object({
      ...channel,
      from: text(320),
      bounce_address: z
        .union([z.literal(""), z.email()])
        .nullable()
        .optional(),
    })
    .optional(),
  sms: z.object({ ...channel, sender_key: text(200) }).optional(),
  whatsapp: z
    .object({
      ...channel,
      from: z
        .string()
        .regex(
          /^(\+?[0-9 ()-]{7,20})?$/,
          "Use a phone number with country code, e.g. +919876543210"
        )
        .nullable()
        .optional(),
      agent_id: text(100),
    })
    .optional(),
})

export type AdminUpdateZohoCpaasSettingsType = z.infer<
  typeof AdminUpdateZohoCpaasSettings
>

/** Body of `POST /admin/zoho-cpaas/test`. */
export const AdminSendZohoCpaasTest = z.object({
  channel: z.enum(["email", "sms", "whatsapp"]),
  /** Email address or phone number to send the test to. */
  to: z.string().min(3).max(320),
  /** Zoho template key or alias; required for SMS and WhatsApp (checked in the workflow). */
  template: z.string().max(500).optional(),
  /** Template merge variables. */
  data: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
  /** Subject of a plain test email. */
  subject: z.string().max(500).optional(),
  /** Body of a plain test email. */
  message: z.string().max(5000).optional(),
})

export type AdminSendZohoCpaasTestType = z.infer<typeof AdminSendZohoCpaasTest>
