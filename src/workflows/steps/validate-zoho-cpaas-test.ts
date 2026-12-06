/**
 * Workflow step that checks a test message can be sent before anything is created.
 */
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { MedusaError } from "@medusajs/framework/utils"

import { ZOHO_CPAAS_SETTINGS_MODULE } from "../../modules/zoho-cpaas-settings"
import type ZohoCpaasSettingsModuleService from "../../modules/zoho-cpaas-settings/service"
import type { ZohoCpaasSettingsChannel } from "../../modules/zoho-cpaas-settings/types"

/** What the guard needs to know about the requested test. */
export type ValidateZohoCpaasTestInput = {
  channel: ZohoCpaasSettingsChannel
  template?: string
}

/**
 * Guards a test send with clear messages, instead of letting it fail inside the
 * provider. It rejects when:
 * - the channel is switched off in saved settings;
 * - no API key is saved and none is set in the environment;
 * - an SMS or WhatsApp test has no template (Zoho only sends approved templates).
 *
 * Read-only, so there is nothing to compensate.
 *
 * @throws MedusaError (`INVALID_DATA`), which the API returns as a 400.
 */
export const validateZohoCpaasTestStep = createStep(
  "validate-zoho-cpaas-test",
  async (input: ValidateZohoCpaasTestInput, { container }) => {
    const service = container.resolve<ZohoCpaasSettingsModuleService>(
      ZOHO_CPAAS_SETTINGS_MODULE
    )
    const settings = await service.getAdminView()
    const channel = settings[input.channel]

    if (settings.configured && !channel.enabled) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Turn on ${input.channel} and save before sending a test.`
      )
    }
    if (!channel.api_key_set && !channel.env_fallback) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Save a ${input.channel} API key before sending a test.`
      )
    }
    if (input.channel !== "email" && !input.template) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `${input.channel === "sms" ? "SMS" : "WhatsApp"} can only send approved templates. Enter a template key or alias.`
      )
    }
    return new StepResponse(true)
  }
)
