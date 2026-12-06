/**
 * Typed API client for the plugin's admin screen.
 *
 * The screen runs in two different admin panels: Medusa's own admin and the
 * Mercur admin. Both ship Medusa's JS SDK (`@medusajs/js-sdk`), so calls go
 * through it rather than a panel-specific client, and the request and response
 * types come from the plugin's own route definitions (`api/admin/zoho-cpaas/types`).
 *
 * The panels sign admins in differently, so each call picks the matching auth:
 * - Mercur admin: a JWT stored under `mercur_admin_auth_token`.
 * - Medusa admin in JWT mode: a JWT stored under `medusa_auth_token`.
 * - Medusa admin by default: a session cookie.
 */
import Medusa from "@medusajs/js-sdk"

import type {
  AdminSendZohoCpaasTestBody,
  AdminUpdateZohoCpaasSettingsBody,
  AdminZohoCpaasSettingsResponse,
  AdminZohoCpaasTestResponse,
} from "../../api/admin/zoho-cpaas/types"

/**
 * Backend origin. Both panels' Vite configs define `__BACKEND_URL__` for the
 * code they build, including plugin screens. When it is missing, the panel's
 * own origin is used, which is right when the backend serves the panel.
 */
declare const __BACKEND_URL__: string | undefined

/** Where the Mercur admin keeps its JWT. */
const MERCUR_TOKEN_KEY_ = "mercur_admin_auth_token"
/** Where Medusa's admin keeps its JWT when it runs in JWT mode. */
const MEDUSA_TOKEN_KEY_ = "medusa_auth_token"

/** SDK instances by auth mode, so each mode is set up once. */
const sdks_ = new Map<string, Medusa>()

/**
 * Resolves the backend's absolute origin for API calls.
 * Medusa's admin may define `__BACKEND_URL__` as "/" (backend serves the admin),
 * so relative values are resolved against the page's address.
 *
 * @returns The backend URL without a trailing slash, e.g. "https://api.example.com".
 */
function backendUrl_(): string {
  const configured =
    typeof __BACKEND_URL__ !== "undefined" && __BACKEND_URL__
      ? __BACKEND_URL__
      : "/"
  return new URL(configured, window.location.href).href.replace(/\/+$/, "")
}

/**
 * Reads a value from localStorage without failing where storage is blocked
 * (some privacy modes throw on access).
 *
 * @param key - Storage key.
 * @returns The stored value, or null.
 */
function readStorage_(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * Returns an SDK set up for the panel the screen runs in. Decided on every call
 * because the admin may sign in (and a token appear) after the page loads.
 *
 * @returns A Medusa JS SDK instance.
 */
function sdk_(): Medusa {
  // A stored token tells us the panel uses JWTs, and where it keeps them.
  // Without one, fall back to Medusa's default session cookie.
  const tokenKey = [MERCUR_TOKEN_KEY_, MEDUSA_TOKEN_KEY_].find((key) =>
    readStorage_(key)
  )
  const cacheKey = tokenKey ?? "session"
  let sdk = sdks_.get(cacheKey)
  if (!sdk) {
    sdk = new Medusa({
      baseUrl: backendUrl_(),
      auth: tokenKey
        ? { type: "jwt", jwtTokenStorageKey: tokenKey }
        : { type: "session" },
    })
    sdks_.set(cacheKey, sdk)
  }
  return sdk
}

/** The plugin's admin API. Errors are thrown with the server's message. */
export const zohoCpaasApi = {
  /**
   * Reads the settings, with API keys masked.
   *
   * @returns `{ settings }`.
   */
  getSettings(): Promise<AdminZohoCpaasSettingsResponse> {
    return sdk_().client.fetch<AdminZohoCpaasSettingsResponse>(
      "/admin/zoho-cpaas/settings"
    )
  },

  /**
   * Saves the settings. Omitted fields keep their stored value.
   *
   * @param body - Fields to change.
   * @returns `{ settings }` after saving.
   */
  saveSettings(
    body: AdminUpdateZohoCpaasSettingsBody
  ): Promise<AdminZohoCpaasSettingsResponse> {
    return sdk_().client.fetch<AdminZohoCpaasSettingsResponse>(
      "/admin/zoho-cpaas/settings",
      { method: "POST", body }
    )
  },

  /**
   * Sends a test message with the saved settings.
   *
   * @param body - Channel, recipient and optional template.
   * @returns The notification id and Zoho's message or request id.
   */
  sendTest(
    body: AdminSendZohoCpaasTestBody
  ): Promise<AdminZohoCpaasTestResponse> {
    return sdk_().client.fetch<AdminZohoCpaasTestResponse>(
      "/admin/zoho-cpaas/test",
      { method: "POST", body }
    )
  },
}
