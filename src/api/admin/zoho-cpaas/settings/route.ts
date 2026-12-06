/**
 * `/admin/zoho-cpaas/settings`: read and save the Zoho CPaaS settings.
 * Admin-only; Medusa's admin authentication guards every `/admin/*` route.
 */
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"

import { ZOHO_CPAAS_SETTINGS_MODULE } from "../../../../modules/zoho-cpaas-settings"
import type ZohoCpaasSettingsModuleService from "../../../../modules/zoho-cpaas-settings/service"
import type { ZohoCpaasSettingsView } from "../../../../modules/zoho-cpaas-settings/types"
import { updateZohoCpaasSettingsWorkflow } from "../../../../workflows/update-zoho-cpaas-settings"
import type { AdminUpdateZohoCpaasSettingsType } from "../validators"

/** Response of both handlers. API keys appear only as masked hints. */
type AdminZohoCpaasSettingsResponse = { settings: ZohoCpaasSettingsView }

/**
 * `GET /admin/zoho-cpaas/settings`: returns the current settings with API keys
 * masked. A read, so it calls the module directly instead of a workflow.
 *
 * @param req - Authenticated admin request.
 * @param res - Responds with `{ settings }`.
 */
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminZohoCpaasSettingsResponse>
) => {
  const service = req.scope.resolve<ZohoCpaasSettingsModuleService>(
    ZOHO_CPAAS_SETTINGS_MODULE
  )
  res.json({ settings: await service.getAdminView() })
}

/**
 * `POST /admin/zoho-cpaas/settings`: saves the settings through the
 * `update-zoho-cpaas-settings` workflow. Blank API keys keep the saved ones.
 *
 * @param req - Authenticated admin request; body validated by `AdminUpdateZohoCpaasSettings`.
 * @param res - Responds with the saved settings, masked.
 */
export const POST = async (
  req: AuthenticatedMedusaRequest<AdminUpdateZohoCpaasSettingsType>,
  res: MedusaResponse<AdminZohoCpaasSettingsResponse>
) => {
  const { result } = await updateZohoCpaasSettingsWorkflow(req.scope).run({
    input: req.validatedBody,
  })
  res.json({ settings: result })
}
