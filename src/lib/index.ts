/**
 * Public library of `medusa-plugin-zoho-cpaas`, importable as
 * `medusa-plugin-zoho-cpaas/lib`: the Zoho CPaaS API client, error type,
 * runtime-configuration hooks and helpers. The notification provider itself is at
 * `medusa-plugin-zoho-cpaas/providers/zoho-cpaas`.
 */
export { ZohoCpaasNotificationService } from "../providers/zoho-cpaas/service"
export { ZohoCpaasClient, ZOHO_CPAAS_API_VERSION } from "./client"
export type { ZohoCpaasClientConfig } from "./client"
export { ZohoCpaasError, parseZohoError } from "./errors"
export type { ZohoErrorDetail } from "./errors"
export {
  ZOHO_CPAAS_BASE_URLS,
  normalizeRegion,
  resolveBaseUrl,
} from "./regions"
export { normalizePhone, resolveTemplate, toMergeInfo } from "./utils"
export {
  setZohoCpaasConfigResolver,
  clearZohoCpaasConfigResolver,
  invalidateZohoCpaasConfig,
  getZohoCpaasRuntimeConfig,
  mergeZohoCpaasOptions,
} from "./runtime"
export type { ZohoCpaasRuntimeConfig, ZohoCpaasConfigResolver } from "./runtime"
export type * from "./types"
