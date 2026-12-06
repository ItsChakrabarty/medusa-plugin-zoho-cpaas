/**
 * Zoho CPaaS settings module: stores the marketplace's Zoho credentials, entered
 * in the admin under Settings → Zoho CPaaS. Registered in `medusa-config.ts`.
 */
import { Module } from "@medusajs/framework/utils"

import ZohoCpaasSettingsModuleService from "./service"

/** Container key of the module. Resolve the service with this, never a raw string. */
export const ZOHO_CPAAS_SETTINGS_MODULE = "zohoCpaasSettings"

export default Module(ZOHO_CPAAS_SETTINGS_MODULE, {
  service: ZohoCpaasSettingsModuleService,
})

export type {
  ZohoCpaasConfigDTO,
  ZohoCpaasSettingsInput,
  ZohoCpaasSettingsView,
} from "./types"
