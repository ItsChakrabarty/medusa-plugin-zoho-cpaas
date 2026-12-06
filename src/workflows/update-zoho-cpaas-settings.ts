/**
 * Workflow behind `POST /admin/zoho-cpaas/settings`.
 */
import {
  createWorkflow,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"

import type { ZohoCpaasSettingsInput } from "../modules/zoho-cpaas-settings/types"
import { saveZohoCpaasSettingsStep } from "./steps/save-zoho-cpaas-settings"

/**
 * Saves the Zoho CPaaS settings. If a later step is ever added and fails, the save
 * is rolled back by the step's compensation.
 *
 * @param input - Validated settings from the admin.
 * @returns The masked settings view.
 */
export const updateZohoCpaasSettingsWorkflow = createWorkflow(
  "update-zoho-cpaas-settings",
  function (input: ZohoCpaasSettingsInput) {
    const settings = saveZohoCpaasSettingsStep(input)
    return new WorkflowResponse(settings)
  }
)
