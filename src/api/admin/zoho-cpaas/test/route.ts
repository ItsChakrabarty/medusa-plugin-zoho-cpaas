/**
 * `/admin/zoho-cpaas/test`: sends a test message with the saved settings.
 * Admin-only; Medusa's admin authentication guards every `/admin/*` route.
 */
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import {
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils"

import { sendZohoCpaasTestWorkflow } from "../../../../workflows/send-zoho-cpaas-test"
import type { AdminSendZohoCpaasTestType } from "../validators"

/** Response of a successful test send. */
type AdminZohoCpaasTestResponse = {
  success: boolean
  channel: "email" | "sms" | "whatsapp"
  notification_id: string
  /** Zoho message id (SMS/WhatsApp) or request id (email). */
  external_id: string | null
}

/**
 * `POST /admin/zoho-cpaas/test`: runs the `send-zoho-cpaas-test` workflow, then
 * reads back the notification to confirm Zoho accepted it.
 *
 * Errors from the provider arrive wrapped by the notification module as
 * "Failed to send notification with id …: <reason>". The prefix is removed so
 * the admin shows Zoho's own reason and codes.
 *
 * @param req - Authenticated admin request; body validated by `AdminSendZohoCpaasTest`.
 * @param res - Responds with the notification id and Zoho's id.
 * @throws MedusaError (`INVALID_DATA`, returned as 400) when the guard rejects
 *   the test, Zoho rejects the message, or nothing was sent.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest<AdminSendZohoCpaasTestType>,
  res: MedusaResponse<AdminZohoCpaasTestResponse>
) => {
  const { channel } = req.validatedBody

  let notificationId: string | undefined
  try {
    const { result } = await sendZohoCpaasTestWorkflow(req.scope).run({
      input: req.validatedBody,
    })
    notificationId = result?.[0]?.id
  } catch (error) {
    // Guard failures are already clear MedusaErrors; pass them through unchanged.
    if (error instanceof MedusaError) {
      throw error
    }
    const reason = ((error as Error)?.message ?? String(error)).replace(
      /^Failed to send notification[^:]*:\s*/s,
      ""
    )
    throw new MedusaError(MedusaError.Types.INVALID_DATA, reason)
  }

  // Read the stored notification to see whether the provider actually sent it.
  // In development, a channel without a key is skipped: status success, but no Zoho id.
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const {
    data: [notification],
  } = await query.graph({
    entity: "notification",
    fields: ["id", "status", "external_id"],
    filters: { id: notificationId },
  })

  if (
    !notification ||
    notification.status !== "success" ||
    !notification.external_id
  ) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `The ${channel} test was not sent (status: ${notification?.status ?? "unknown"}). Check that the channel has an API key and the required fields.`
    )
  }

  res.json({
    success: true,
    channel,
    notification_id: notification.id,
    external_id: notification.external_id ?? null,
  })
}
