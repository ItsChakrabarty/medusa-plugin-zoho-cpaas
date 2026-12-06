/**
 * Zoho CPaaS data centers and their API origins.
 *
 * Zoho hosts every CPaaS account in one regional data center, and the API must be
 * called on that region's domain. A key from an Indian account, for example, only
 * works against `https://cpaas.zoho.in`.
 */
import type { ZohoCpaasRegion } from "./types"

/**
 * API origin for each data center, taken from
 * https://www.zoho.com/cpaas/help/api/multiple-data-centers.html.
 * Canada is the odd one out: it lives on `zohocloud.ca`, not `zoho.ca`.
 */
export const ZOHO_CPAAS_BASE_URLS: Record<ZohoCpaasRegion, string> = {
  com: "https://cpaas.zoho.com",
  eu: "https://cpaas.zoho.eu",
  in: "https://cpaas.zoho.in",
  "com.au": "https://cpaas.zoho.com.au",
  jp: "https://cpaas.zoho.jp",
  ca: "https://cpaas.zohocloud.ca",
  ae: "https://cpaas.zoho.ae",
  sg: "https://cpaas.zoho.sg",
  uk: "https://cpaas.zoho.uk",
  sa: "https://cpaas.zoho.sa",
}

/** Friendly spellings people tend to type, mapped to the official region id. */
const REGION_ALIASES: Record<string, ZohoCpaasRegion> = {
  us: "com",
  au: "com.au",
}

/**
 * Type guard: checks that a value is one of the official region ids.
 *
 * @param value - Anything, usually a string from configuration.
 * @returns `true` when `value` is a key of {@link ZOHO_CPAAS_BASE_URLS}.
 */
export function isZohoCpaasRegion(value: unknown): value is ZohoCpaasRegion {
  return typeof value === "string" && value in ZOHO_CPAAS_BASE_URLS
}

/**
 * Turns user input such as `"IN"`, `".in"`, `"us"` or `"au"` into an official
 * region id.
 *
 * @param value - The region as configured, or `undefined` when not set.
 * @returns The region id, or `undefined` when the input is missing or unknown.
 *   Callers decide whether unknown means "use the default" or "fail validation".
 */
export function normalizeRegion(
  value: string | undefined
): ZohoCpaasRegion | undefined {
  if (value === undefined) {
    return undefined
  }
  // Lower-case it and drop a leading dot so ".IN" and "in" mean the same thing.
  const cleaned = value.trim().toLowerCase().replace(/^\./, "")
  const resolved = REGION_ALIASES[cleaned] ?? cleaned
  return isZohoCpaasRegion(resolved) ? resolved : undefined
}

/**
 * Works out the API origin to call.
 *
 * @param region - Data center of the account; defaults to `"com"` (United States).
 * @param override - Explicit origin (a proxy or a mock server). Wins over `region`.
 * @returns The origin without a trailing slash, e.g. `https://cpaas.zoho.in`.
 */
export function resolveBaseUrl(
  region: ZohoCpaasRegion | undefined,
  override?: string
): string {
  if (override) {
    // Strip trailing slashes so joining with "/v1.1/..." never produces "//".
    return override.replace(/\/+$/, "")
  }
  return ZOHO_CPAAS_BASE_URLS[region ?? "com"]
}
