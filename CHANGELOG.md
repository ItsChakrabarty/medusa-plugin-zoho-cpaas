# Changelog

## 0.2.0

- Renamed from `mercur-plugin-zoho-cpaas` to `medusa-plugin-zoho-cpaas`: the plugin now works in any Medusa store, with or without Mercur.
- The admin screen no longer needs Mercur's packages. It calls the API through Medusa's JS SDK (`@medusajs/js-sdk`, a new peer dependency) and works with Medusa's session or JWT login and with Mercur's.
- Medusa's admin loads the screen through the new `./admin` export; it appears under **Settings → Extensions**.
- In the Mercur admin the page now sits under a new **Communication** settings group.
- Texts fall back to the bundled English when the panel doesn't provide the plugin's translations. `react-i18next` peer range widened to 13+.
- The runtime-config registry key changed with the package name (`Symbol.for("medusa-plugin-zoho-cpaas/runtime-config")`).

## 0.1.1

- Security: the settings module now refuses to start in production unless `encryptionSecret` is set and at least 32 characters long. Before, it silently fell back to `COOKIE_SECRET` or a built-in value that is public in this repository, so saved keys could be decrypted by anyone with a database copy. Development keeps the fallbacks, with a warning.
- New export `resolveEncryptionSecret` (in `lib/secret-crypto`).

## 0.1.0

- First release, as a Medusa plugin (then named `mercur-plugin-zoho-cpaas`).
- Notification provider (`medusa-plugin-zoho-cpaas/providers/zoho-cpaas`) for Zoho CPaaS email (raw and template), SMS and WhatsApp.
- All ten Zoho data centers, plus a `baseUrl` override.
- Template mapping with `key:` / `alias:` prefixes, merge-info flattening for SMS and WhatsApp, and phone number normalisation.
- Typed `ZohoCpaasClient` with delivery-status lookups (`getSmsMessage`, `getWhatsAppMessage`), exported from `medusa-plugin-zoho-cpaas/lib`.
- Opt-in retries for 429/502/503/504.
- Settings module that stores API keys encrypted (AES-256-GCM) and feeds them to the provider at runtime. `onUnconfigured: "skip" | "error"` sets what happens when a channel has no key.
- Admin API (`/admin/zoho-cpaas/settings`, `/admin/zoho-cpaas/test`) and a **Settings → Zoho CPaaS** screen for the Mercur admin panel, with test sends.
- Workflows `updateZohoCpaasSettingsWorkflow` and `sendZohoCpaasTestWorkflow`.
