/**
 * Encryption of secrets saved from admin settings (Zoho CPaaS, Razorpay, ...) at rest.
 *
 * Keys are encrypted with AES-256-GCM, which provides both confidentiality and
 * tamper detection. The 256-bit key is derived from a configured secret
 * (`SETTINGS_ENCRYPTION_SECRET`) with SHA-256 and a fixed context string, so the
 * same secret used elsewhere can't produce the same key.
 */
import crypto from "crypto"

/** Format version, stored as the first token, so the scheme can change later. */
const VERSION = "v1"

/**
 * Derives the 32-byte AES key from the configured secret.
 *
 * @param secret - The configured encryption secret.
 * @returns A 32-byte key, the same for the same secret.
 */
function deriveKey_(secret: string): Buffer {
  return crypto.createHash("sha256").update(`app-settings:${secret}`).digest()
}

/**
 * Encrypts a value for storage.
 *
 * A fresh random 12-byte IV is used for every call, as GCM requires, so encrypting
 * the same key twice gives different ciphertexts.
 *
 * @param plain - The value to protect, e.g. an API key or secret.
 * @param secret - The configured encryption secret.
 * @returns `v1.<iv>.<auth tag>.<ciphertext>`, each part base64url-encoded.
 */
export function encryptSecret(plain: string, secret: string): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey_(secret), iv)
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return [
    VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".")
}

/**
 * Decrypts a stored value.
 *
 * It never throws: a wrong secret, corrupted data or an unknown format all return
 * `null`, so callers can tell the operator the key must be entered again.
 *
 * @param token - Output of {@link encryptSecret}, or null/undefined when nothing is stored.
 * @param secret - The configured encryption secret.
 * @returns The plain value, or `null` when it is missing or can't be decrypted.
 */
export function decryptSecret(
  token: string | null | undefined,
  secret: string
): string | null {
  if (!token) {
    return null
  }
  const [version, iv, tag, data] = token.split(".")
  if (version !== VERSION || !iv || !tag || !data) {
    return null
  }
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      deriveKey_(secret),
      Buffer.from(iv, "base64url")
    )
    // The auth tag makes final() throw if the data or the secret doesn't match.
    decipher.setAuthTag(Buffer.from(tag, "base64url"))
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8")
  } catch {
    return null
  }
}

/**
 * Builds a hint that identifies a saved key without revealing it.
 *
 * @param plain - The decrypted key, or null.
 * @returns `"••••" + last 4 characters`, only `"••••"` for short keys (where 4
 *   characters would reveal too much), or `null` when there is no key.
 */
export function secretHint(plain: string | null): string | null {
  if (!plain) {
    return null
  }
  return plain.length <= 8 ? "••••" : `••••${plain.slice(-4)}`
}

/** Shortest encryption secret accepted in production (32 characters ≈ 192+ bits of randomness). */
export const MIN_ENCRYPTION_SECRET_LENGTH = 32

/** Fallback used only outside production when no secret is configured at all. */
const DEV_FALLBACK_SECRET_ = "supersecret"

/** Inputs of {@link resolveEncryptionSecret}. */
export type ResolveEncryptionSecretInput = {
  /** The `encryptionSecret` plugin option (normally `SETTINGS_ENCRYPTION_SECRET`). */
  encryptionSecret?: string
  /** Name shown in messages, e.g. "Zoho CPaaS settings". */
  label: string
  /** Environment to read `NODE_ENV` and `COOKIE_SECRET` from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>
  /** Called with a warning when a fallback secret is used (outside production only). */
  warn?: (message: string) => void
}

/**
 * Picks the secret that saved API keys are encrypted with.
 *
 * Why this exists: this package is public, so any built-in fallback value is
 * known to everyone. In production a missing or short secret would let anyone
 * with a database dump decrypt the saved keys, so the module refuses to start
 * instead of falling back. Outside production it falls back to `COOKIE_SECRET`
 * and then to a fixed development value, with a warning, so local setups keep
 * working without extra configuration.
 *
 * @param input - The configured secret, a label for messages, the environment
 *   and an optional warning callback.
 * @returns The secret to derive the encryption key from.
 * @throws Error when `NODE_ENV` is `production` and `encryptionSecret` is missing
 *   or shorter than {@link MIN_ENCRYPTION_SECRET_LENGTH} characters.
 */
export function resolveEncryptionSecret(
  input: ResolveEncryptionSecretInput
): string {
  const env = input.env ?? process.env
  const configured = input.encryptionSecret?.trim()
  const production = env.NODE_ENV === "production"

  // Production: only an explicit, long enough secret is safe. Fail at startup
  // with instructions rather than encrypt with a guessable value.
  if (production) {
    if (!configured) {
      throw new Error(
        `${input.label}: an encryption secret is required in production. Set SETTINGS_ENCRYPTION_SECRET to a random value of at least ${MIN_ENCRYPTION_SECRET_LENGTH} characters and pass it as the plugin's encryptionSecret option.`
      )
    }
    if (configured.length < MIN_ENCRYPTION_SECRET_LENGTH) {
      throw new Error(
        `${input.label}: the encryption secret is too short (${configured.length} characters). Use a random value of at least ${MIN_ENCRYPTION_SECRET_LENGTH} characters.`
      )
    }
    return configured
  }

  if (configured) {
    return configured
  }

  // Development and tests: keep working, but say which fallback is in use.
  // Keys saved with a fallback become unreadable once a real secret is set.
  const cookieSecret = env.COOKIE_SECRET?.trim()
  input.warn?.(
    `${input.label}: SETTINGS_ENCRYPTION_SECRET is not set; using ${cookieSecret ? "COOKIE_SECRET" : "a built-in development secret"} to encrypt saved keys. This is refused in production.`
  )
  return cookieSecret || DEV_FALLBACK_SECRET_
}
