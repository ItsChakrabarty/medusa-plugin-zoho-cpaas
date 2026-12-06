/**
 * Translation hook for the plugin's admin screens.
 *
 * Why this exists: the screens run in two admin panels. In the Mercur admin the
 * plugin's keys are merged into the panel's i18n, so the host translates them
 * (and a project can override any key). Medusa's own admin keeps its own copy
 * of `react-i18next`, and a store can end up with a second copy for plugins;
 * the plugin's `useTranslation` then has no i18n instance and would print raw
 * keys. So each key is translated by the host when the host knows it, and
 * otherwise from the English text bundled with the plugin.
 */
import { useCallback } from "react"
import { useTranslation } from "react-i18next"

import en from "../i18n/en.json"

/** Values for `{{name}}` placeholders in a message. */
type TranslateVars = Record<string, string | number | null | undefined>

/** Translates a key such as `section.title`, filling `{{name}}` placeholders. */
export type PluginT = (key: string, vars?: TranslateVars) => string

/**
 * Looks up a dotted key in the bundled English messages.
 *
 * @param key - Dotted key, e.g. "razorpay.webhook.title".
 * @returns The message, or undefined when the key doesn't exist.
 */
function lookup_(key: string): string | undefined {
  let node: unknown = en
  // Walk one key segment per pass, stopping as soon as the path breaks.
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === "string" ? node : undefined
}

/**
 * Fills `{{name}}` placeholders the way i18next does by default.
 *
 * @param message - Message with placeholders.
 * @param vars - Values by placeholder name; missing ones become "".
 * @returns The finished text.
 */
function interpolate_(message: string, vars?: TranslateVars): string {
  return message.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => {
    const value = vars?.[name]
    return value === undefined || value === null ? "" : String(value)
  })
}

/**
 * Returns the plugin's translate function for the current panel.
 *
 * @returns `t(key, vars)`: the host's translation when it has the key, else the
 *   bundled English text, else the key itself.
 */
export function usePluginT(): PluginT {
  const { t, i18n } = useTranslation()
  return useCallback<PluginT>(
    (key, vars) => {
      // The host has an initialised i18n instance that knows this key.
      if (i18n?.isInitialized && i18n.exists(key)) {
        return t(key, vars ?? {}) as string
      }
      const fallback = lookup_(key)
      return fallback === undefined ? key : interpolate_(fallback, vars)
    },
    [t, i18n]
  )
}
