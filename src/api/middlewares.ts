/**
 * Route middlewares of the plugin: body validation for the Zoho CPaaS admin routes.
 */
import { defineMiddlewares } from "@medusajs/medusa"
import { validateAndTransformBody } from "@medusajs/framework/http"

import {
  AdminSendZohoCpaasTest,
  AdminUpdateZohoCpaasSettings,
} from "./admin/zoho-cpaas/validators"

export default defineMiddlewares({
  routes: [
    {
      // Save Zoho CPaaS settings: validate and normalise the body (blank keys → "keep").
      method: ["POST"],
      matcher: "/admin/zoho-cpaas/settings",
      middlewares: [validateAndTransformBody(AdminUpdateZohoCpaasSettings)],
    },
    {
      // Send a Zoho CPaaS test message: validate channel, recipient and template.
      method: ["POST"],
      matcher: "/admin/zoho-cpaas/test",
      middlewares: [validateAndTransformBody(AdminSendZohoCpaasTest)],
    },
  ],
})
