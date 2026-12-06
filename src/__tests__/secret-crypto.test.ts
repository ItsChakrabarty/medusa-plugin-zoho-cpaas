/**
 * Unit tests for encryption of saved settings secrets. Run with `bun run test`.
 */
import { describe, expect, it } from "vitest"
import { decryptSecret, encryptSecret, secretHint } from "../lib/secret-crypto"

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
