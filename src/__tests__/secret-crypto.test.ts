/**
 * Unit tests for encryption of saved settings secrets. Run with `bun run test`.
 */
import { describe, expect, it } from "vitest"
import {
  MIN_ENCRYPTION_SECRET_LENGTH,
  decryptSecret,
  encryptSecret,
  resolveEncryptionSecret,
  secretHint,
} from "../lib/secret-crypto"

describe("settings secret encryption", () => {
  // Encrypting then decrypting with the same secret gives the original key back.
  it("round-trips a value", () => {
    const token = encryptSecret("my-zoho-api-key-1234", "secret-a")
    expect(decryptSecret(token, "secret-a")).toBe("my-zoho-api-key-1234")
  })

  // The stored form is versioned and never contains the plain key.
  it("stores ciphertext only, in the v1 format", () => {
    const token = encryptSecret("PLAINTEXT-KEY", "secret-a")
    expect(token.startsWith("v1.")).toBe(true)
    expect(token.split(".")).toHaveLength(4)
    expect(token).not.toContain("PLAINTEXT-KEY")
  })

  // A random IV per call means identical keys don't produce identical ciphertext.
  it("uses a fresh IV each time", () => {
    expect(encryptSecret("same", "s")).not.toBe(encryptSecret("same", "s"))
  })

  // A changed secret, tampered data or junk input returns null instead of throwing.
  it("returns null when it can't decrypt", () => {
    const token = encryptSecret("value", "secret-a")
    expect(decryptSecret(token, "secret-b")).toBeNull()
    expect(decryptSecret(token.slice(0, -2) + "xx", "secret-a")).toBeNull()
    expect(decryptSecret("not-a-token", "secret-a")).toBeNull()
    expect(decryptSecret(null, "secret-a")).toBeNull()
  })

  // Hints show the last four characters, except for short keys or no key.
  it("builds hints without revealing short keys", () => {
    expect(secretHint("abcdefghij1234")).toBe("••••1234")
    expect(secretHint("short")).toBe("••••")
    expect(secretHint(null)).toBeNull()
  })
})

describe("choosing the encryption secret", () => {
  const strong = "x".repeat(MIN_ENCRYPTION_SECRET_LENGTH)

  // Production with a long enough configured secret: used as is, no warning.
  it("uses a strong configured secret in production", () => {
    const warnings: string[] = []
    const secret = resolveEncryptionSecret({
      encryptionSecret: strong,
      label: "Test",
      env: { NODE_ENV: "production", COOKIE_SECRET: "cookie" },
      warn: (m) => warnings.push(m),
    })
    expect(secret).toBe(strong)
    expect(warnings).toEqual([])
  })

  // Production without a secret must stop startup, even if COOKIE_SECRET is set,
  // because the public fallback would make saved keys readable to anyone.
  it("refuses to start in production without a secret", () => {
    expect(() =>
      resolveEncryptionSecret({
        label: "Test",
        env: { NODE_ENV: "production", COOKIE_SECRET: "cookie" },
      })
    ).toThrow(/required in production/)
    expect(() =>
      resolveEncryptionSecret({
        encryptionSecret: "   ",
        label: "Test",
        env: { NODE_ENV: "production" },
      })
    ).toThrow(/required in production/)
  })

  // Production with a short secret (e.g. the well-known "supersecret") is refused.
  it("refuses a short secret in production", () => {
    expect(() =>
      resolveEncryptionSecret({
        encryptionSecret: "supersecret",
        label: "Test",
        env: { NODE_ENV: "production" },
      })
    ).toThrow(/too short/)
  })

  // Outside production a configured secret of any length is used without a warning.
  it("uses a configured secret in development", () => {
    const warnings: string[] = []
    expect(
      resolveEncryptionSecret({
        encryptionSecret: "dev-secret",
        label: "Test",
        env: { NODE_ENV: "development" },
        warn: (m) => warnings.push(m),
      })
    ).toBe("dev-secret")
    expect(warnings).toEqual([])
  })

  // Outside production the fallbacks still work, each with a warning that names it.
  it("falls back to COOKIE_SECRET, then a dev secret, with a warning", () => {
    const warnings: string[] = []
    const warn = (m: string) => warnings.push(m)
    expect(
      resolveEncryptionSecret({
        label: "Test",
        env: { COOKIE_SECRET: "cookie" },
        warn,
      })
    ).toBe("cookie")
    expect(resolveEncryptionSecret({ label: "Test", env: {}, warn })).toBe(
      "supersecret"
    )
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toMatch(/COOKIE_SECRET/)
    expect(warnings[1]).toMatch(/built-in development secret/)
  })
})
