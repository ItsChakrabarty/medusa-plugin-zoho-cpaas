/**
 * Workflow step that saves the Zoho CPaaS settings, with compensation.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { invalidateZohoCpaasConfig } from "../../lib"

import { ZOHO_CPAAS_SETTINGS_MODULE } from "../../modules/zoho-cpaas-settings"
import type ZohoCpaasSettingsModuleService from "../../modules/zoho-cpaas-settings/service"
import type {
  ZohoCpaasConfigDTO,
  ZohoCpaasSettingsInput,
} from "../../modules/zoho-cpaas-settings/types"

/**
 * Saves the settings (one mutation) and clears the notification provider's cached
 * config in this process, so the next send uses the new keys immediately. Other
 * processes (e.g. a worker) pick them up within the 30-second cache window.
 *
 * Invoke:
 * - Input: validated settings from the admin.
 * - Returns: the masked view of the saved settings.
 * - Passes the previous row to compensation.
 *
 * Compensate: restores the previous row (or deletes the new one) and clears the cache again.
 */
export const saveZohoCpaasSettingsStep = createStep(
  "save-zoho-cpaas-settings",
  async (input: ZohoCpaasSettingsInput, { container }) => {
    const service = container.resolve<ZohoCpaasSettingsModuleService>(
      ZOHO_CPAAS_SETTINGS_MODULE
    )
    const previous = await service.getConfigRow()
    const settings = await service.saveSettings(input)
    invalidateZohoCpaasConfig()
    return new StepResponse(settings, previous)
  },
  async (previous: ZohoCpaasConfigDTO | null | undefined, { container }) => {
    const service = container.resolve<ZohoCpaasSettingsModuleService>(
      ZOHO_CPAAS_SETTINGS_MODULE
    )
    await service.restoreConfigRow(previous ?? null)
    invalidateZohoCpaasConfig()
  }
)
