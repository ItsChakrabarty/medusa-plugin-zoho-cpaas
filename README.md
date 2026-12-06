# medusa-plugin-zoho-cpaas

[Zoho CPaaS](https://www.zoho.com/cpaas/) for [Medusa v2](https://medusajs.com) stores and [Mercur](https://mercurjs.com) marketplaces, packaged as a [Medusa plugin](https://docs.medusajs.com/learn/fundamentals/plugins). It sends email, SMS and WhatsApp through Zoho, and lets operators manage the keys in the admin.

| Channel | Zoho API | Notes |
|---|---|---|
| `email` | `POST /v1.1/email`, `POST /v1.1/email/template` | Raw HTML/text, or stored templates with merge info. Attachments and inline images. |
| `sms` | `POST /v1.1/sms` | Pre-approved (DLT) templates. Zoho offers SMS in the **IN** data center only. |
| `whatsapp` | `POST /v1.1/whatsapp` | Pre-approved WhatsApp Business templates. |

What the plugin adds to your app:

| Part | What it does |
|---|---|
| Notification provider (`medusa-plugin-zoho-cpaas/providers/zoho-cpaas`) | Sends `email`, `sms` and `whatsapp` notifications. All ten Zoho data centers. |
| Settings module (`zohoCpaasSettings`) | Stores keys per channel, encrypted with AES-256-GCM. The admin only ever sees the last four characters. |
| Admin API | `GET`/`POST /admin/zoho-cpaas/settings`, `POST /admin/zoho-cpaas/test` (send a test message). |
| Admin screen | Medusa admin: **Settings → Extensions → Zoho CPaaS**. Mercur admin: **Settings → Communication → Zoho CPaaS**. |
| Workflows | `updateZohoCpaasSettingsWorkflow`, `sendZohoCpaasTestWorkflow` (from `medusa-plugin-zoho-cpaas/workflows`). |

> This is a community package, not an official Zoho, Medusa or Mercur product.

## Install

```bash
npm install medusa-plugin-zoho-cpaas
# or: yarn add / pnpm add / bun add
```

Requires Node 20+ and Medusa 2.5 or later. Mercur is optional: the plugin works in any Medusa store, and in Mercur 2.4+ marketplaces it also places its page under a **Communication** settings group. Tested with Medusa 2.22 and Mercur 2.4.

## Zoho setup

1. Sign up for Zoho CPaaS, then add and verify your sending domain (**Domains**).
2. Create an **Agent**. For each channel you use, open **Agents → {agent} → SMTP/API → API Setup** and copy that channel's API key. Zoho issues a **separate key per channel**.
3. **SMS:** register a sender (sender ID) and get DLT-approved templates. Note the sender key and each template's key or alias.
4. **WhatsApp:** connect your WhatsApp Business Account and sender number to the Agent, and get your message templates approved.

## Configure

Add the plugin, and register its provider under the notification module, in `medusa-config.ts`. Medusa allows only one provider per channel, so keep the local provider for the admin `feed` channel.

```ts
module.exports = defineConfig({
  // ...
  plugins: [
    {
      resolve: "medusa-plugin-zoho-cpaas",
      options: {
        // Encrypts saved API keys. Use a long random value and keep it stable:
        // changing it makes saved keys unreadable.
        encryptionSecret: process.env.SETTINGS_ENCRYPTION_SECRET,
        // Channels whose keys are also set in env variables (shown as a fallback in the admin).
        envChannels: [],
      },
    },
  ],
  modules: [
    {
      resolve: "@medusajs/medusa/notification",
      options: {
        providers: [
          {
            resolve: "@medusajs/medusa/notification-local",
            id: "local",
            options: { channels: ["feed"] },
          },
          {
            resolve: "medusa-plugin-zoho-cpaas/providers/zoho-cpaas",
            id: "zoho-cpaas",
            options: {
              channels: ["email", "sms", "whatsapp"],
              runtimeConfig: true, // read keys saved in the admin
              onUnconfigured: process.env.NODE_ENV === "production" ? "error" : "skip",
              region: "in", // your CPaaS data center
              defaultCountryCode: "+91", // for numbers saved without a country code
            },
          },
        ],
      },
    },
  ],
})
```

Then run the plugin's migration and start the app:

```bash
npx medusa db:migrate
```

Open the admin, go to the **Zoho CPaaS** settings page (under **Extensions** in Medusa's admin, **Communication** in Mercur's), paste each channel's API key, set the sender details and save. Use **Send a test** to check a channel.

### Plugin options

| Option | Type | Description |
|---|---|---|
| `encryptionSecret` | `string` | Secret for encrypting saved keys. **Required in production**, at least 32 random characters: the app won't start without it. In development it falls back to `COOKIE_SECRET`, then a built-in value, with a warning. Generate one with `openssl rand -base64 32`. |
| `envChannels` | `("email" \| "sms" \| "whatsapp")[]` | Channels that also have keys in env variables, so the admin can show "using env key". |

### Provider options

Every key can also be set here instead of in the admin. Admin values win field by field, so these act as fallbacks.

| Option | Type | Default | Description |
|---|---|---|---|
| `channels` | `string[]` | — | Medusa channels this provider handles (required by Medusa). |
| `runtimeConfig` | `boolean` | `false` | Read settings saved in the admin. |
| `onUnconfigured` | `"skip" \| "error"` | `"error"` | What to do when a channel has no key yet. |
| `region` | `com` `eu` `in` `com.au` `jp` `ca` `ae` `sg` `uk` `sa` | `com` | Data center of your CPaaS account. `us` and `au` are accepted as aliases. |
| `baseUrl` | `string` | from `region` | Overrides the API origin, e.g. a proxy or a mock server in tests. |
| `email.apiKey` | `string` | — | Email API key of the Agent. |
| `email.from` | `string \| { address, name? }` | — | Default sender (`"Name <a@b.com>"` works). The domain must be verified. |
| `email.replyTo` | address or list | — | Default reply-to. |
| `email.bounceAddress` | `string` | — | Verified bounce address. |
| `email.trackOpens` / `trackClicks` | `boolean` | Zoho default | Tracking. |
| `email.templates` | `Record<string, string>` | — | Medusa template name → Zoho template (see [Templates](#templates)). |
| `sms.apiKey` | `string` | — | SMS API key of the Agent. |
| `sms.senderKey` | `string` | — | Sender key of your approved sender ID. |
| `sms.templates` | `Record<string, string>` | — | Template mapping. |
| `whatsapp.apiKey` | `string` | — | WhatsApp API key of the Agent. |
| `whatsapp.from` | `string` | — | Your WhatsApp sender number. |
| `whatsapp.agentId` | `string` | key's Agent | Agent ID, if needed. |
| `whatsapp.templates` | `Record<string, string>` | — | Template mapping. |
| `channelMap` | `Record<string, "email" \| "sms" \| "whatsapp">` | identity | Use other Medusa channel names, e.g. `{ "otp-sms": "sms" }`. |
| `defaultCountryCode` | `string` | — | Prefix for phone numbers without a country code, e.g. `"+91"`. |
| `timeoutMs` | `number` | `15000` | Request timeout. |
| `maxRetries` | `number` | `0` | Retries on 429/502/503/504. Off by default because Zoho has no idempotency key, so a retried send can be delivered twice. |

### How admin keys reach the provider

The settings module registers a resolver with the provider at startup. The provider reads it on each send, cached for 30 seconds per process, and saving in the admin clears the cache. If the resolver fails, the provider keeps the last good value. A channel switched off in the admin is off even if an env key exists.

If you only want the provider (no admin screen), you can still use it on its own: skip the `plugins` entry, leave `runtimeConfig` off and pass keys as options. To feed keys from your own storage, use the hooks from `medusa-plugin-zoho-cpaas/lib`:

```ts
import { setZohoCpaasConfigResolver, invalidateZohoCpaasConfig } from "medusa-plugin-zoho-cpaas/lib"

setZohoCpaasConfigResolver(async () => {
  const s = await loadSettingsFromDb() // your code; decrypt keys here
  return {
    region: s.region,
    sms: s.smsEnabled ? { apiKey: s.smsKey, senderKey: s.senderKey } : { enabled: false },
  }
}, { ttlMs: 30_000 })

// after saving new settings:
invalidateZohoCpaasConfig()
```

## Sending

Use Medusa's notification module from a workflow step or subscriber:

```ts
import { Modules } from "@medusajs/framework/utils"

const notifications = container.resolve(Modules.NOTIFICATION)

// Email with your own HTML. `content` takes priority over templates.
await notifications.createNotifications({
  to: "buyer@example.com",
  channel: "email",
  template: "order-placed",
  content: { subject: "Order #1001 confirmed", html: "<h1>Thanks!</h1>" },
})

// Email from a Zoho template. `data` becomes merge_info.
await notifications.createNotifications({
  to: "buyer@example.com",
  channel: "email",
  template: "order-placed",
  data: { name: "Asha", order: { display_id: 1001 } },
})

// SMS and WhatsApp are template-only.
await notifications.createNotifications({
  to: "+919876543210",
  channel: "whatsapp",
  template: "order-shipped",
  data: { tracking: "AWB123" },
})
```

The notification's `external_id` is Zoho's `message_id` for SMS and WhatsApp. Zoho's email API returns only a `request_id`, so email stores that instead.

### Templates

`template` is a Medusa-side name. It is looked up in the channel's `templates` map, then turned into a Zoho reference:

- `key:<value>` → `template_key`
- `alias:<value>` → `template_alias`
- no prefix: a UUID is sent as `template_key`, anything else as `template_alias`

Unmapped names pass through the same rule. So if you name your Zoho template aliases after your Medusa templates, you don't need a map at all.

### Merge data

- **Email templates:** `data` is sent as `merge_info` unchanged, so nested objects are kept.
- **SMS and WhatsApp:** `data` is flattened into string variables. `{ otp: 123456, customer: { first_name: "Ravi" } }` becomes `{ otp: "123456", "customer.first_name": "Ravi" }`. Arrays and `null` are dropped, and nesting stops at 3 levels.

`provider_data.merge_info` is merged on top. Use it to send exactly the variables a template expects.

### `provider_data`

| Key | Channels | Effect |
|---|---|---|
| `template_key` / `template_alias` | all | Use this Zoho template, bypassing the map. For email it also wins over `content`. |
| `merge_info` | all | Extra or overriding merge variables. |
| `client_reference` | all | Your reference, echoed in Zoho logs (max 100 chars for SMS and WhatsApp). |
| `from` | email, whatsapp | Override the sender. |
| `cc`, `bcc`, `reply_to` | email | Address, comma-separated list or array. |
| `subject` | email | Subject when `content.subject` is missing. |
| `bounce_address`, `track_opens`, `track_clicks`, `mime_headers` | email | Per-message overrides. |
| `sender_key` | sms | Override the sender ID. |
| `agent_id` | whatsapp | Override the Agent. |

Attachments are supported for email. Medusa attachments with `disposition: "inline"` and an `id` become inline images (`cid:<id>`) on raw HTML emails.

## Delivery status

Zoho doesn't document delivery webhooks for these APIs, but it does expose message logs. Use the bundled client:

```ts
import { ZohoCpaasClient } from "medusa-plugin-zoho-cpaas/lib"

const zoho = new ZohoCpaasClient({ region: "in" })
const log = await zoho.getSmsMessage(process.env.ZOHO_CPAAS_SMS_API_KEY!, notification.external_id!)
log.data?.status // "delivered" | "sent" | "undelivered" | "failed" | "process_failed" | ...
```

`getWhatsAppMessage` works the same way and adds the `read` status. The client can also send directly with `sendEmail`, `sendEmailTemplate`, `sendSms` and `sendWhatsApp`.

## Errors

Zoho errors become a `MedusaError` whose message includes Zoho's codes and request ID, e.g. `Zoho CPaaS sms: Zoho CPaaS request failed (401 TM_4001/SMS_107): Invalid associated sender [request_id …]`. Medusa then marks the notification as `failure`. API keys are never logged, and recipients are masked in logs. The original `ZohoCpaasError` (with `status`, `code`, `detailCode`, `requestId`) is kept as `cause`.

Look up codes in Zoho's error tables for [email](https://www.zoho.com/cpaas/help/api/email-api-error-codes.html), [SMS](https://www.zoho.com/cpaas/help/api/sms-api-error-codes.html) and [WhatsApp](https://www.zoho.com/cpaas/help/api/whatsapp-api-error-codes.html).

## Development

```bash
npm install
npm run build        # server code + one admin bundle for both panels, into .medusa/server
npm run check-types  # server code, tests and admin screens
npm test             # vitest; Zoho is mocked at the HTTP layer
```

To try changes in an app, add the plugin to the app's `package.json` (`"medusa-plugin-zoho-cpaas": "workspace:*"` in a monorepo, or `npx medusa plugin:publish` + `npx medusa plugin:add medusa-plugin-zoho-cpaas` with yalc), rebuild the plugin after each change and restart the app. In a Bun workspace, use the hoisted linker (`[install] linker = "hoisted"` in `bunfig.toml`) so the plugin and the app share one copy of Medusa.

### How the admin screen works in both panels

The screen is built once (by Mercur's CLI) into `.medusa/server/src/admin/index.mjs`. The Mercur admin reads that file directly, including `_navigation.ts` (the Communication group). Medusa's admin loads `medusa-admin.mjs` (the package's `./admin` export), which re-exports the same build in the shape Medusa expects. API calls go through Medusa's JS SDK and use whichever login the panel has: Mercur's token, Medusa's token in JWT mode, or Medusa's session cookie. Texts come from the panel's translations when it has them, otherwise from the plugin's bundled English.

## License

[MIT](./LICENSE)
