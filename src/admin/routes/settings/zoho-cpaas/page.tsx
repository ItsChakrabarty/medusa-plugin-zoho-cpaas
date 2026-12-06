/**
 * Admin page: Settings → Zoho CPaaS.
 *
 * Lets an operator enter the Zoho CPaaS API keys and sender details for email,
 * SMS and WhatsApp, and send a test message. Keys are write-only: the API returns
 * only a masked hint (e.g. "••••ab12"), and a blank key field means "keep the
 * saved key".
 *
 * It works in both Medusa's admin and the Mercur admin. Data flows through the
 * plugin's typed client (`zohoCpaasApi`, built on Medusa's JS SDK), and
 * all text comes from `src/admin/i18n/en.json` under `zohoCpaas`.
 */
import { useEffect, useState, type ReactNode } from "react"

import {
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  Select,
  StatusBadge,
  Switch,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui"
import { ChatBubbleLeftRight } from "@medusajs/icons"
import type { RouteConfig } from "@mercurjs/dashboard-sdk"
import type { ZohoCpaasSettingsView } from "../../../../modules/zoho-cpaas-settings/types"
import { zohoCpaasApi } from "../../../lib/client"
import { usePluginT } from "../../../lib/i18n"

/**
 * Sidebar entry under Settings. The label is an i18n key in the default
 * namespace. Mercur lists it under the "Communication" group declared in
 * `_navigation.ts`; Medusa's admin ignores `group` and lists it under Extensions.
 */
export const config: RouteConfig = {
  label: "zohoCpaas.title",
  icon: ChatBubbleLeftRight,
  translationNs: "translation",
  group: "communication",
}

/** Breadcrumb shown in the top bar. */
export const handle = {
  breadcrumb: () => "Zoho CPaaS",
}

/** Settings as returned by `GET /admin/zoho-cpaas/settings`. */
type Settings = ZohoCpaasSettingsView

type Channel = "email" | "sms" | "whatsapp"

/** All channels, in display order. */
const CHANNELS: Channel[] = ["email", "sms", "whatsapp"]

/** Zoho data centers, in display order (India first, as the most common for this marketplace). */
const REGIONS = [
  "in",
  "com",
  "eu",
  "uk",
  "com.au",
  "ca",
  "jp",
  "sg",
  "ae",
  "sa",
] as const

type Region = (typeof REGIONS)[number]

/**
 * Type guard for region ids coming back from the API as plain strings.
 *
 * @param value - Region from the API.
 * @returns `true` when it is one of {@link REGIONS}.
 */
function isRegion(value: string): value is Region {
  return (REGIONS as readonly string[]).includes(value)
}

/** Editable state of one channel's form section. */
type ChannelForm = {
  enabled: boolean
  /** New key typed by the operator; blank keeps the saved key. */
  api_key: string
  /** Operator clicked "Remove" for the saved key. */
  clear_api_key: boolean
  /** Template mapping as "name = ref" lines. */
  templates: string
  // Channel-specific fields; each channel only uses its own.
  from: string
  bounce_address: string
  sender_key: string
  agent_id: string
}

/** Editable state of the whole page. */
type Form = {
  region: Region
  default_country_code: string
  email: ChannelForm
  sms: ChannelForm
  whatsapp: ChannelForm
}

/** Result of parsing "name = value" lines; `error` names the bad line. */
type ParsedPairs = { value: Record<string, string>; error?: { line: string } }

/**
 * Formats a template map as editable "name = ref" lines.
 *
 * @param templates - Stored mapping.
 * @returns One line per entry.
 */
function templatesToText(
  templates: Record<string, string> | undefined
): string {
  // One "name = ref" line per mapping entry.
  return Object.entries(templates ?? {})
    .map(([name, ref]) => `${name} = ${ref}`)
    .join("\n")
}

/**
 * Parses "name = value" lines, used for template mappings and test variables.
 * Blank lines are ignored.
 *
 * @param text - Textarea content.
 * @returns The parsed map, plus the first malformed line if any.
 */
function parsePairs(text: string): ParsedPairs {
  const value: Record<string, string> = {}
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)

  // Each line must have a name before the first "=" and a value after it.
  for (const line of lines) {
    const i = line.indexOf("=")
    if (i <= 0 || !line.slice(i + 1).trim()) {
      return { value, error: { line } }
    }
    value[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return { value }
}

/**
 * Turns the API's settings into editable form state. API key fields always start
 * blank because the saved key is never sent to the browser.
 *
 * @param s - Settings from the API.
 * @returns Initial form state.
 */
function toForm(s: Settings): Form {
  /**
   * Builds one channel's form state.
   *
   * @param c - The channel.
   * @returns The channel's form section.
   */
  const channel = (c: Channel): ChannelForm => ({
    enabled: s[c].enabled,
    api_key: "",
    clear_api_key: false,
    templates: templatesToText(s[c].templates),
    from:
      (c === "email"
        ? s.email.from
        : c === "whatsapp"
          ? s.whatsapp.from
          : null) ?? "",
    bounce_address: s.email.bounce_address ?? "",
    sender_key: s.sms.sender_key ?? "",
    agent_id: s.whatsapp.agent_id ?? "",
  })
  return {
    region: isRegion(s.region) ? s.region : "in",
    default_country_code: s.default_country_code ?? "",
    email: channel("email"),
    sms: channel("sms"),
    whatsapp: channel("whatsapp"),
  }
}

/**
 * Extracts a displayable message from a client error.
 *
 * @param e - Error thrown by the client (the JS SDK's FetchError carries the backend's message).
 * @param fallback - Text to show when the error has no message.
 * @returns The message.
 */
function errorMessage(e: unknown, fallback: string): string {
  return (e as { message?: string })?.message || fallback
}

/**
 * The settings page. It loads the settings on mount, keeps an editable copy, and
 * saves everything in one request.
 *
 * States: loading, load error (with retry), and loaded (form plus test section).
 */
export default function ZohoCpaasSettingsPage() {
  const t = usePluginT()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Incremented by the Retry button to load the settings again. */
  const [reloadKey, setReloadKey] = useState(0)

  // Load the settings on mount and on every retry, then reset the form to the
  // saved values. State is only set in the promise callbacks, and not at all if
  // the page unmounted (or a newer load started) meanwhile.
  useEffect(() => {
    let cancelled = false
    zohoCpaasApi
      .getSettings()
      .then(({ settings }) => {
        if (cancelled) return
        setSettings(settings)
        setForm(toForm(settings))
        setLoadError(null)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setLoadError(errorMessage(e, t("zohoCpaas.genericError")))
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey, t])

  /** Retry after a failed load: clear the error and trigger the effect again. */
  const retry = () => {
    setLoadError(null)
    setReloadKey((k) => k + 1)
  }

  /**
   * Updates fields of one channel's form section.
   *
   * @param c - The channel.
   * @param patch - Fields to change.
   */
  const setChannel = (c: Channel, patch: Partial<ChannelForm>) =>
    setForm((f) => (f ? { ...f, [c]: { ...f[c], ...patch } } : f))

  /**
   * Validates the template mappings and saves all settings.
   * Blank API keys are sent as `undefined`, which the API reads as "keep".
   */
  const save = async () => {
    if (!form) return

    // Parse each channel's template mapping; stop at the first malformed line.
    const templates: Partial<Record<Channel, Record<string, string>>> = {}
    for (const c of CHANNELS) {
      const parsed = parsePairs(form[c].templates)
      if (parsed.error) {
        toast.error(
          t("zohoCpaas.templatesInvalid", {
            channel: t(`zohoCpaas.channels.${c}`),
            error: t("zohoCpaas.pairInvalid", { line: parsed.error.line }),
          })
        )
        return
      }
      templates[c] = parsed.value
    }

    /**
     * Builds the fields every channel sends.
     *
     * @param c - The channel.
     * @returns On/off, new key (or undefined to keep), remove flag and templates.
     */
    const base = (c: Channel) => ({
      enabled: form[c].enabled,
      api_key: form[c].api_key || undefined,
      clear_api_key: form[c].clear_api_key || undefined,
      templates: templates[c],
    })

    setSaving(true)
    try {
      const { settings } = await zohoCpaasApi.saveSettings({
        region: form.region,
        default_country_code: form.default_country_code.trim() || null,
        email: {
          ...base("email"),
          from: form.email.from.trim() || null,
          bounce_address: form.email.bounce_address.trim() || null,
        },
        sms: { ...base("sms"), sender_key: form.sms.sender_key.trim() || null },
        whatsapp: {
          ...base("whatsapp"),
          from: form.whatsapp.from.trim() || null,
          agent_id: form.whatsapp.agent_id.trim() || null,
        },
      })
      setSettings(settings)
      setForm(toForm(settings))
      toast.success(t("zohoCpaas.saved"))
    } catch (e) {
      toast.error(errorMessage(e, t("zohoCpaas.genericError")))
    } finally {
      setSaving(false)
    }
  }

  if (loadError) {
    return (
      <Container className="px-6 py-4">
        <Heading>{t("zohoCpaas.title")}</Heading>
        <Text size="small" className="text-ui-fg-error mt-2">
          {t("zohoCpaas.loadError", { message: loadError })}
        </Text>
        <Button
          size="small"
          variant="secondary"
          className="mt-4"
          onClick={retry}
        >
          {t("zohoCpaas.retry")}
        </Button>
      </Container>
    )
  }

  if (!settings || !form) {
    return (
      <Container className="px-6 py-4">
        <Text size="small" className="text-ui-fg-subtle">
          {t("zohoCpaas.loading")}
        </Text>
      </Container>
    )
  }

  return (
    <div className="flex flex-col gap-y-3">
      <Container className="divide-y p-0">
        <div className="flex items-center justify-between px-6 py-4">
          <div>
            <Heading>{t("zohoCpaas.title")}</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              {t("zohoCpaas.description")}
            </Text>
          </div>
          <div className="flex gap-x-2">
            {/* One status badge per channel: green ready, orange on but missing a key, grey off. */}
            {CHANNELS.map((c) => (
              <ChannelStatus
                key={c}
                label={t(`zohoCpaas.channels.${c}`)}
                channel={settings[c]}
              />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">
          <Field
            label={t("zohoCpaas.general.region")}
            hint={t("zohoCpaas.general.regionHint")}
          >
            <Select
              value={form.region}
              onValueChange={(v) =>
                isRegion(v) && setForm({ ...form, region: v })
              }
            >
              <Select.Trigger>
                <Select.Value />
              </Select.Trigger>
              <Select.Content>
                {/* One option per Zoho data center. */}
                {REGIONS.map((r) => (
                  <Select.Item key={r} value={r}>
                    {t(`zohoCpaas.regions.${r}`)}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </Field>
          <Field
            label={t("zohoCpaas.general.countryCode")}
            hint={t("zohoCpaas.general.countryCodeHint")}
          >
            <Input
              value={form.default_country_code}
              placeholder="+91"
              onChange={(e) =>
                setForm({ ...form, default_country_code: e.target.value })
              }
            />
          </Field>
        </div>
      </Container>

      <ChannelSection
        channel="email"
        description={t("zohoCpaas.email.description")}
        settings={settings}
        form={form.email}
        onChange={(p) => setChannel("email", p)}
      >
        <Field
          label={t("zohoCpaas.email.from")}
          hint={t("zohoCpaas.email.fromHint")}
        >
          <Input
            value={form.email.from}
            placeholder="Marketplace <noreply@yourdomain.com>"
            onChange={(e) => setChannel("email", { from: e.target.value })}
          />
        </Field>
        <Field
          label={t("zohoCpaas.email.bounce")}
          hint={t("zohoCpaas.email.bounceHint")}
        >
          <Input
            value={form.email.bounce_address}
            placeholder="bounce@bounce.yourdomain.com"
            onChange={(e) =>
              setChannel("email", { bounce_address: e.target.value })
            }
          />
        </Field>
      </ChannelSection>

      <ChannelSection
        channel="sms"
        description={t("zohoCpaas.sms.description")}
        settings={settings}
        form={form.sms}
        onChange={(p) => setChannel("sms", p)}
        warning={
          form.sms.enabled && form.region !== "in"
            ? t("zohoCpaas.sms.regionWarning")
            : undefined
        }
      >
        <Field
          label={t("zohoCpaas.sms.senderKey")}
          hint={t("zohoCpaas.sms.senderKeyHint")}
        >
          <Input
            value={form.sms.sender_key}
            onChange={(e) => setChannel("sms", { sender_key: e.target.value })}
          />
        </Field>
      </ChannelSection>

      <ChannelSection
        channel="whatsapp"
        description={t("zohoCpaas.whatsapp.description")}
        settings={settings}
        form={form.whatsapp}
        onChange={(p) => setChannel("whatsapp", p)}
      >
        <Field
          label={t("zohoCpaas.whatsapp.from")}
          hint={t("zohoCpaas.whatsapp.fromHint")}
        >
          <Input
            value={form.whatsapp.from}
            placeholder="+919876543210"
            onChange={(e) => setChannel("whatsapp", { from: e.target.value })}
          />
        </Field>
        <Field
          label={t("zohoCpaas.whatsapp.agentId")}
          hint={t("zohoCpaas.whatsapp.agentIdHint")}
        >
          <Input
            value={form.whatsapp.agent_id}
            onChange={(e) =>
              setChannel("whatsapp", { agent_id: e.target.value })
            }
          />
        </Field>
      </ChannelSection>

      <div className="flex justify-end">
        <Button onClick={() => void save()} isLoading={saving}>
          {t("zohoCpaas.save")}
        </Button>
      </div>

      <TestSection settings={settings} />
    </div>
  )
}

/**
 * A labelled form field with an optional hint below it.
 *
 * @param props.label - Field label.
 * @param props.hint - Help text under the control.
 * @param props.children - The input control.
 */
function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-y-2">
      <Label size="small" weight="plus">
        {label}
      </Label>
      {children}
      {hint && (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {hint}
        </Text>
      )}
    </div>
  )
}

/**
 * Status badge for one channel in the page header.
 *
 * @param props.label - Channel name.
 * @param props.channel - The channel's saved settings.
 * @returns Green when on with a usable key, orange when on but missing a usable
 *   key, grey when off.
 */
function ChannelStatus({
  label,
  channel,
}: {
  label: string
  channel: Settings[Channel]
}) {
  const ready =
    channel.enabled &&
    (channel.api_key_set || channel.env_fallback) &&
    !channel.api_key_unreadable
  return (
    <StatusBadge color={ready ? "green" : channel.enabled ? "orange" : "grey"}>
      {label}
    </StatusBadge>
  )
}

/**
 * One channel's settings card: on/off switch, API key (write-only), the
 * channel's own fields (passed as children) and the template mapping.
 *
 * @param props.channel - Which channel this card edits.
 * @param props.description - One-line explanation under the title.
 * @param props.settings - Saved settings, for key status and hints.
 * @param props.form - The channel's editable state.
 * @param props.onChange - Applies changes to the channel's state.
 * @param props.warning - Optional warning shown at the bottom (e.g. wrong region for SMS).
 * @param props.children - Channel-specific fields.
 */
function ChannelSection(props: {
  channel: Channel
  description: string
  settings: Settings
  form: ChannelForm
  onChange: (patch: Partial<ChannelForm>) => void
  warning?: string
  children: ReactNode
}) {
  const t = usePluginT()
  const { channel, description, settings, form, onChange, warning, children } =
    props
  const saved = settings[channel]

  // Explain the key's state, most important first: unreadable, pending removal,
  // saved (with hint), env fallback, or nothing saved.
  let keyHint = t("zohoCpaas.channel.keyNone")
  if (saved.api_key_unreadable) keyHint = t("zohoCpaas.channel.keyUnreadable")
  else if (form.clear_api_key) keyHint = t("zohoCpaas.channel.keyWillBeRemoved")
  else if (saved.api_key_set)
    keyHint = t("zohoCpaas.channel.keySavedHint", {
      hint: saved.api_key_hint ?? "",
    })
  else if (saved.env_fallback) keyHint = t("zohoCpaas.channel.keyFromEnv")

  return (
    <Container className="divide-y p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <div>
          <div className="flex items-center gap-x-2">
            <Heading level="h2">{t(`zohoCpaas.channels.${channel}`)}</Heading>
            {saved.api_key_set && !saved.api_key_unreadable && (
              <Badge size="2xsmall">{t("zohoCpaas.channel.keySaved")}</Badge>
            )}
            {!saved.api_key_set && saved.env_fallback && (
              <Badge size="2xsmall">{t("zohoCpaas.channel.usingEnvKey")}</Badge>
            )}
          </div>
          <Text size="small" className="text-ui-fg-subtle">
            {description}
          </Text>
        </div>
        <div className="flex items-center gap-x-2">
          <Label size="small" htmlFor={`${channel}-enabled`}>
            {form.enabled
              ? t("zohoCpaas.channel.on")
              : t("zohoCpaas.channel.off")}
          </Label>
          <Switch
            id={`${channel}-enabled`}
            checked={form.enabled}
            onCheckedChange={(v) => onChange({ enabled: v })}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-2">
        <Field label={t("zohoCpaas.channel.apiKey")} hint={keyHint}>
          <div className="flex gap-x-2">
            {/* Password input with autocomplete off: the browser must not save Zoho keys. */}
            <Input
              type="password"
              autoComplete="off"
              value={form.api_key}
              placeholder={
                saved.api_key_set
                  ? (saved.api_key_hint ?? "••••")
                  : t("zohoCpaas.channel.apiKeyPlaceholder")
              }
              onChange={(e) =>
                onChange({ api_key: e.target.value, clear_api_key: false })
              }
              className="flex-1"
            />
            {saved.api_key_set && (
              <Button
                size="small"
                variant="secondary"
                type="button"
                onClick={() =>
                  onChange({ clear_api_key: !form.clear_api_key, api_key: "" })
                }
              >
                {form.clear_api_key
                  ? t("zohoCpaas.channel.keep")
                  : t("zohoCpaas.channel.remove")}
              </Button>
            )}
          </div>
        </Field>
        {children}
        <div className="md:col-span-2">
          <Field
            label={t("zohoCpaas.channel.templates")}
            hint={t("zohoCpaas.channel.templatesHint")}
          >
            <Textarea
              rows={3}
              value={form.templates}
              placeholder={
                channel === "email"
                  ? "order-placed = alias:order-confirmation"
                  : "otp = alias:login-otp"
              }
              onChange={(e) => onChange({ templates: e.target.value })}
            />
          </Field>
        </div>
        {warning && (
          <Text size="small" className="text-ui-fg-error md:col-span-2">
            {warning}
          </Text>
        )}
      </div>
    </Container>
  )
}

/**
 * "Send a test" card. It sends one message through the saved settings, so it
 * exercises the full path: admin → API → workflow → notification module →
 * Zoho provider → Zoho.
 *
 * @param props.settings - Saved settings, to mark switched-off channels.
 */
function TestSection({ settings }: { settings: Settings }) {
  const t = usePluginT()
  const [channel, setChannel] = useState<Channel>("email")
  const [to, setTo] = useState("")
  const [template, setTemplate] = useState("")
  const [variables, setVariables] = useState("")
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  /**
   * Validates the variables and sends the test. Success shows Zoho's id; errors
   * (guard messages or Zoho's own reason) are shown as a toast.
   */
  const send = async () => {
    const parsed = parsePairs(variables)
    if (parsed.error) {
      toast.error(
        t("zohoCpaas.test.variablesInvalid", {
          error: t("zohoCpaas.pairInvalid", { line: parsed.error.line }),
        })
      )
      return
    }
    setSending(true)
    setResult(null)
    try {
      const res = await zohoCpaasApi.sendTest({
        channel,
        to: to.trim(),
        template: template.trim() || undefined,
        data: Object.keys(parsed.value).length ? parsed.value : undefined,
      })
      setResult(
        t(
          channel === "email"
            ? "zohoCpaas.test.resultEmail"
            : "zohoCpaas.test.resultMessage",
          { id: res.external_id ?? "n/a" }
        )
      )
      toast.success(
        t("zohoCpaas.test.sent", {
          channel: t(`zohoCpaas.channels.${channel}`),
        })
      )
    } catch (e) {
      setResult(null)
      toast.error(errorMessage(e, t("zohoCpaas.genericError")))
    } finally {
      setSending(false)
    }
  }

  // SMS and WhatsApp can only send approved templates, so a template is required.
  const needsTemplate = channel !== "email"

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">{t("zohoCpaas.test.title")}</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          {t("zohoCpaas.test.description")}
        </Text>
      </div>
      <div className="grid grid-cols-1 gap-4 px-6 py-4 md:grid-cols-3">
        <Field label={t("zohoCpaas.test.channel")}>
          <Select
            value={channel}
            onValueChange={(v) => setChannel(v as Channel)}
          >
            <Select.Trigger>
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              {/* One option per channel; switched-off channels are marked. */}
              {CHANNELS.map((c) => {
                const name = t(`zohoCpaas.channels.${c}`)
                return (
                  <Select.Item key={c} value={c}>
                    {settings[c].enabled
                      ? name
                      : t("zohoCpaas.test.channelOff", { channel: name })}
                  </Select.Item>
                )
              })}
            </Select.Content>
          </Select>
        </Field>
        <Field
          label={
            channel === "email"
              ? t("zohoCpaas.test.toEmail")
              : t("zohoCpaas.test.toPhone")
          }
        >
          <Input
            value={to}
            placeholder={
              channel === "email" ? "you@example.com" : "+919876543210"
            }
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
        <Field
          label={
            needsTemplate
              ? t("zohoCpaas.test.template")
              : t("zohoCpaas.test.templateOptional")
          }
          hint={
            needsTemplate
              ? t("zohoCpaas.test.templateHint")
              : t("zohoCpaas.test.templateHintEmail")
          }
        >
          <Input
            value={template}
            placeholder="alias:my-template"
            onChange={(e) => setTemplate(e.target.value)}
          />
        </Field>
        {(needsTemplate || template) && (
          <div className="md:col-span-3">
            <Field
              label={t("zohoCpaas.test.variables")}
              hint={t("zohoCpaas.test.variablesHint")}
            >
              <Textarea
                rows={2}
                value={variables}
                placeholder="otp = 123456"
                onChange={(e) => setVariables(e.target.value)}
              />
            </Field>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between px-6 py-4">
        <Text size="small" className="text-ui-fg-subtle">
          {result ?? " "}
        </Text>
        <Button
          size="small"
          variant="secondary"
          onClick={() => void send()}
          isLoading={sending}
          disabled={!to.trim() || (needsTemplate && !template.trim())}
        >
          {t("zohoCpaas.test.send")}
        </Button>
      </div>
    </Container>
  )
}
