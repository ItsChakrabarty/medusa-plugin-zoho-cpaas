/**
 * Runtime configuration: credentials supplied while the app is running.
 *
 * Provider options in `medusa-config.ts` are fixed at startup. This file lets an
 * application register a function, the "resolver", that the provider calls to fetch
 * current settings. That lets operators change API keys in an admin screen without
 * a restart.
 *
 * The resolver lives on `globalThis` under a well-known symbol, so the app and the
 * provider share it even if bundling loads this package twice.
 */
import type {
  ZohoCpaasEmailOptions,
  ZohoCpaasOptions,
  ZohoCpaasSmsOptions,
  ZohoCpaasWhatsAppOptions,
} from "./types"

/** Channel settings supplied at runtime: any subset of the static options, plus `enabled`. */
type RuntimeChannel<T> = Partial<T> & {
  /** `false` switches the channel off, even if the static options configure it. */
  enabled?: boolean
}

/**
 * Configuration supplied at runtime, e.g. from settings an operator saves in the
 * admin. Values override the static provider options field by field; empty values
 * (`undefined`, `null`, `""`) are ignored, so they never wipe a static value.
 */
export interface ZohoCpaasRuntimeConfig {
  region?: ZohoCpaasOptions["region"]
  baseUrl?: string
  defaultCountryCode?: string
  /** `null` turns the channel off, the same as `{ enabled: false }`. */
  email?: RuntimeChannel<ZohoCpaasEmailOptions> | null
  sms?: RuntimeChannel<ZohoCpaasSmsOptions> | null
  whatsapp?: RuntimeChannel<ZohoCpaasWhatsAppOptions> | null
}

/** A function returning the current runtime configuration, synchronously or not. */
export type ZohoCpaasConfigResolver = () =>
  | ZohoCpaasRuntimeConfig
  | null
  | undefined
  | Promise<ZohoCpaasRuntimeConfig | null | undefined>

/** Shared state behind the public functions below. */
interface RuntimeState {
  /** The registered resolver, if any. */
  resolver?: ZohoCpaasConfigResolver
  /** How long a resolved value is reused before calling the resolver again. */
  ttlMs: number
  /** Last resolved value and when it was fetched. */
  cached?: { value: ZohoCpaasRuntimeConfig | undefined; at: number }
  /** A resolver call in progress; concurrent sends wait on it instead of calling again. */
  inflight?: Promise<ZohoCpaasRuntimeConfig | undefined>
}

/** Global registry key. `Symbol.for` returns the same symbol in every copy of this package. */
const STATE_KEY = Symbol.for("mercur-plugin-zoho-cpaas/runtime-config")

/**
 * Returns the process-wide state object, creating it on first use.
 *
 * @returns The shared {@link RuntimeState}.
 */
function state_(): RuntimeState {
  const registry = globalThis as unknown as Record<
    symbol,
    RuntimeState | undefined
  >
  return (registry[STATE_KEY] ??= { ttlMs: 30_000 })
}

/**
 * Registers the function the provider calls to read runtime configuration, e.g.
 * API keys stored in your database. Registering again replaces the previous
 * resolver and clears the cache.
 *
 * @param resolver - Returns the current settings. Do decryption here.
 * @param opts.ttlMs - How long to reuse a result. Default 30000 ms. In multi-process
 *   deployments (server + worker) this is how quickly other processes see changes.
 */
export function setZohoCpaasConfigResolver(
  resolver: ZohoCpaasConfigResolver,
  opts: { ttlMs?: number } = {}
): void {
  const s = state_()
  s.resolver = resolver
  s.ttlMs = opts.ttlMs ?? 30_000
  s.cached = undefined
  s.inflight = undefined
}

/** Removes the resolver; the provider goes back to its static options only. */
export function clearZohoCpaasConfigResolver(): void {
  const s = state_()
  s.resolver = undefined
  s.cached = undefined
  s.inflight = undefined
}

/**
 * Drops the cached runtime configuration in this process, so the next send calls
 * the resolver again. Call it right after saving new settings.
 */
export function invalidateZohoCpaasConfig(): void {
  const s = state_()
  s.cached = undefined
  s.inflight = undefined
}

/**
 * Tells whether a resolver is registered.
 *
 * @returns `true` when {@link setZohoCpaasConfigResolver} has been called and not cleared.
 */
export function hasZohoCpaasConfigResolver(): boolean {
  return !!state_().resolver
}

/**
 * Returns the current runtime configuration, using the cache when it is fresh.
 *
 * Concurrent callers share one resolver call. If the resolver throws, the last good
 * value is returned when there is one; otherwise the error is rethrown.
 *
 * @returns The runtime configuration, or `undefined` when no resolver is registered
 *   or the resolver returned nothing.
 * @throws Whatever the resolver throws, when there is no cached value to fall back to.
 */
export async function getZohoCpaasRuntimeConfig(): Promise<
  ZohoCpaasRuntimeConfig | undefined
> {
  const s = state_()
  if (!s.resolver) {
    return undefined
  }
  if (s.cached && Date.now() - s.cached.at < s.ttlMs) {
    return s.cached.value
  }
  if (!s.inflight) {
    const resolver = s.resolver
    s.inflight = (async () => {
      try {
        const value = (await resolver()) ?? undefined
        s.cached = { value, at: Date.now() }
        return value
      } catch (error) {
        // A database blip shouldn't stop notifications that worked a moment ago.
        if (s.cached) {
          return s.cached.value
        }
        throw error
      } finally {
        s.inflight = undefined
      }
    })()
  }
  return s.inflight
}

/**
 * Tells whether a runtime value should override a static one.
 *
 * @param value - The runtime value.
 * @returns `false` for `undefined`, `null` and `""`, which mean "not set".
 */
function isSet_(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ""
}

/**
 * Merges one channel's runtime settings over its static settings.
 *
 * @param base - Static channel options from `medusa-config.ts`, if any.
 * @param override - Runtime channel settings, if any.
 * @returns The merged options, or `undefined` when the channel is switched off
 *   (`null` or `enabled: false`) or neither side configures it.
 */
function mergeChannel_<T extends { templates?: Record<string, string> }>(
  base: T | undefined,
  override: RuntimeChannel<T> | null | undefined
): T | undefined {
  if (override === null || override?.enabled === false) {
    return undefined
  }
  if (!override) {
    return base
  }
  const merged: Record<string, unknown> = { ...(base ?? {}) }

  // Copy every runtime field that is actually set. `enabled` is control, not config;
  // `templates` is merged key by key so static and runtime mappings combine.
  for (const [key, value] of Object.entries(override)) {
    if (key === "enabled" || !isSet_(value)) {
      continue
    }
    if (key === "templates") {
      merged.templates = {
        ...(base?.templates ?? {}),
        ...(value as Record<string, string>),
      }
    } else {
      merged[key] = value
    }
  }
  return merged as T
}

/**
 * Applies runtime configuration on top of static provider options.
 *
 * @param base - Static options from `medusa-config.ts`.
 * @param runtime - Runtime configuration, or `undefined` for "none".
 * @returns The options to send with. `base` itself when there is no runtime config.
 */
export function mergeZohoCpaasOptions(
  base: ZohoCpaasOptions,
  runtime?: ZohoCpaasRuntimeConfig
): ZohoCpaasOptions {
  if (!runtime) {
    return base
  }
  return {
    ...base,
    region: isSet_(runtime.region) ? runtime.region : base.region,
    baseUrl: isSet_(runtime.baseUrl) ? runtime.baseUrl : base.baseUrl,
    defaultCountryCode: isSet_(runtime.defaultCountryCode)
      ? runtime.defaultCountryCode
      : base.defaultCountryCode,
    email: mergeChannel_(base.email, runtime.email),
    sms: mergeChannel_(base.sms, runtime.sms),
    whatsapp: mergeChannel_(base.whatsapp, runtime.whatsapp),
  }
}
