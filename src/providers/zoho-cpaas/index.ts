/**
 * Notification module provider entry of the plugin. Register it in the app's
 * `medusa-config.ts` under `@medusajs/medusa/notification` with
 * `resolve: "mercur-plugin-zoho-cpaas/providers/zoho-cpaas"`.
 */
import { ModuleProvider, Modules } from "@medusajs/framework/utils"

import { ZohoCpaasNotificationService } from "./service"

/** Registers the Zoho CPaaS service with Medusa's notification module. */
export default ModuleProvider(Modules.NOTIFICATION, {
  services: [ZohoCpaasNotificationService],
})
