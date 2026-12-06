# Changelog

## 0.1.1

- Security: the settings module now refuses to start in production unless `encryptionSecret` is set and at least 32 characters long. Before, it silently fell back to `COOKIE_SECRET` or a built-in value that is public in this repository, so saved keys could be decrypted by anyone with a database copy. Development keeps the fallbacks, with a warning.
- New export `resolveEncryptionSecret` (in `lib/secret-crypto`).

## 0.1.0

- First release, as a Medusa plugin (`mercur-plugin-zoho-cpaas`).
- Notification provider (`mercur-plugin-zoho-cpaas/providers/zoho-cpaas`) for Zoho CPaaS email (raw and template), SMS and WhatsApp.
- All ten Zoho data centers, plus a `baseUrl` override.
- Template mapping with `key:` / `alias:` prefixes, merge-info flattening for SMS and WhatsApp, and phone number normalisation.
- Typed `ZohoCpaasClient` with delivery-status lookups (`getSmsMessage`, `getWhatsAppMessage`), exported from `mercur-plugin-zoho-cpaas/lib`.
- Opt-in retries for 429/502/503/504.
- Settings module that stores API keys encrypted (AES-256-GCM) and feeds them to the provider at runtime. `onUnconfigured: "skip" | "error"` sets what happens when a channel has no key.
- Admin API (`/admin/zoho-cpaas/settings`, `/admin/zoho-cpaas/test`) and a **Settings → Zoho CPaaS** screen for the Mercur admin panel, with test sends.
- Workflows `updateZohoCpaasSettingsWorkflow` and `sendZohoCpaasTestWorkflow`.
