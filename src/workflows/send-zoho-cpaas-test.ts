/**
 * Workflow behind `POST /admin/zoho-cpaas/test`: sends one test message through
 * Medusa's notification module, and so through the Zoho CPaaS provider, using the
 * saved settings.
 */
import {
  createWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { sendNotificationsStep } from "@medusajs/medusa/core-flows"
import type { CreateNotificationDTO } from "@medusajs/framework/types"

import type { ZohoCpaasSettingsChannel } from "../modules/zoho-cpaas-settings/types"
import { validateZohoCpaasTestStep } from "./steps/validate-zoho-cpaas-test"

/** Input of the test send, as validated by the route. */
export type SendZohoCpaasTestInput = {
  channel: ZohoCpaasSettingsChannel
  /** Email address or phone number. */
  to: string
  /** Zoho template key or alias. Required for SMS and WhatsApp. */
  template?: string
  /** Template merge variables. */
  data?: Record<string, string | number | boolean>
  /** Subject of a plain test email. */
  subject?: string
  /** Body of a plain test email. */
  message?: string
}

/** Default body of a plain test email. */
const DEFAULT_TEST_MESSAGE =
  "This is a test message from your marketplace. Zoho CPaaS email is working."

/**
 * Escapes text for safe use inside HTML, so a message typed in the admin can't
 * inject markup into the email.
 *
 * @param text - Plain text.
 * @returns The text with `& < > " '` replaced by entities.
 */
function escapeHtml_(text: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }
  return text.replace(/[&<>"']/g, (ch) => entities[ch] ?? ch)
}

/**
 * Builds the notification to send from the test input.
 *
 * An email without a template becomes a plain message with a subject, text and
 * escaped HTML. Anything else is sent as a template notification with `data` as
 * merge variables.
 *
 * @param input - The test input.
 * @returns A single-item list, the shape `sendNotificationsStep` expects.
 */
function buildTestNotification_(
  input: SendZohoCpaasTestInput
): CreateNotificationDTO[] {
  if (input.channel === "email" && !input.template) {
    const body = input.message?.trim() || DEFAULT_TEST_MESSAGE
    return [
      {
        to: input.to,
        channel: input.channel,
        template: "zoho-cpaas-test",
        content: {
          subject: input.subject?.trim() || "Zoho CPaaS test",
          text: body,
          html: `<p>${escapeHtml_(body)}</p>`,
        },
      },
    ]
  }
  return [
    {
      to: input.to,
      channel: input.channel,
      template: input.template ?? "",
      data: input.data ?? {},
    },
  ]
}

/**
 * Sends a test message:
 * 1. Guard: the channel is on, has a key, and SMS/WhatsApp have a template.
 * 2. Build the notification (in a `transform`, because the composition body may
 *    not contain logic).
 * 3. Send it with Medusa's built-in `sendNotificationsStep`.
 *
 * @param input - Validated test input.
 * @returns The created notification records (status and Zoho id are read by the route).
 */
export const sendZohoCpaasTestWorkflow = createWorkflow(
  "send-zoho-cpaas-test",
  function (input: SendZohoCpaasTestInput) {
    validateZohoCpaasTestStep(
      transform({ input }, ({ input }) => ({
        channel: input.channel,
        template: input.template,
      }))
    )
    const notifications = transform({ input }, ({ input }) =>
      buildTestNotification_(input)
    )
    const sent = sendNotificationsStep(notifications)
    return new WorkflowResponse(sent)
  }
)
