/**
 * Request and response shapes of the plugin's admin API, shared by the route
 * handlers and the admin screen so both sides stay in step.
 *
 * Only types live here (no runtime code), so the admin bundle can import this
 * file without pulling server code into the browser.
 */
import type { z } from "@medusajs/framework/zod"

import type { ZohoCpaasSettingsView } from "../../../modules/zoho-cpaas-settings/types"
import type {
  AdminSendZohoCpaasTest,
  AdminUpdateZohoCpaasSettings,
} from "./validators"

/** Body of `POST /admin/zoho-cpaas/settings`, as the admin sends it. */
export type AdminUpdateZohoCpaasSettingsBody = z.input<
  typeof AdminUpdateZohoCpaasSettings
>

/** Response of `GET` and `POST /admin/zoho-cpaas/settings`. API keys appear only as masked hints. */
export type AdminZohoCpaasSettingsResponse = { settings: ZohoCpaasSettingsView }

/** Body of `POST /admin/zoho-cpaas/test`, as the admin sends it. */
export type AdminSendZohoCpaasTestBody = z.input<typeof AdminSendZohoCpaasTest>

/** Response of a successful `POST /admin/zoho-cpaas/test`. */
export type AdminZohoCpaasTestResponse = {
  success: boolean
  channel: "email" | "sms" | "whatsapp"
  notification_id: string
  /** Zoho message id (SMS/WhatsApp) or request id (email). */
  external_id: string | null
}
