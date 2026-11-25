import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/security/password";

describe("password hashing (Argon2id)", () => {
  it("produces an argon2id PHC string with OWASP parameters", async () => {
    const hash = await hashPassword("correct horse battery 9");
    expect(hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
  });

  it("verifies the right password and rejects the wrong one", async () => {
    const hash = await hashPassword("correct horse battery 9");
    expect(await verifyPassword(hash, "correct horse battery 9")).toBe(true);
    expect(await verifyPassword(hash, "Correct horse battery 9")).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("same-password-1")).not.toBe(await hashPassword("same-password-1"));
  });

  it("treats a malformed hash as a mismatch instead of throwing", async () => {
    expect(await verifyPassword("not-a-hash", "whatever")).toBe(false);
  });
});
