import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "@/lib/security/redirect";
import { redactSensitive } from "@/lib/security/sanitize";
import { generateToken, hashToken } from "@/lib/security/tokens";
import { escapeHtml } from "@/server/services/email/templates";

describe("safeRedirectPath (open-redirect protection)", () => {
  it.each(["/workspaces", "/acme/dashboard?tab=1", "/a/b#c"])("allows same-origin path %s", (p) => {
    expect(safeRedirectPath(p)).toBe(p);
  });

  it.each([
    "https://evil.com",
    "//evil.com",
    "/\\evil.com",
    "javascript:alert(1)",
    "evil.com",
    "",
    "/foo\nbar",
    undefined,
    42,
  ])("rejects %s", (p) => {
    expect(safeRedirectPath(p)).toBe("/workspaces");
  });
});

describe("redactSensitive", () => {
  it("redacts secrets and sensitive personal data at any depth", () => {
    const out = redactSensitive({
      email: "a@b.in",
      password: "hunter2",
      nested: { accessToken: "x", passportNumber: "P123", bankAccountNumber: "999", ok: 1 },
      list: [{ apiKey: "k" }],
    });
    expect(out).toEqual({
      email: "a@b.in",
      password: "[redacted]",
      nested: { accessToken: "[redacted]", passportNumber: "[redacted]", bankAccountNumber: "[redacted]", ok: 1 },
      list: [{ apiKey: "[redacted]" }],
    });
  });
});

describe("tokens", () => {
  it("generates unique 256-bit url-safe tokens", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("hashes deterministically without exposing the token", () => {
    const t = generateToken();
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashToken(t)).not.toContain(t);
  });
});

describe("email escaping", () => {
  it("escapes HTML in user-controlled values", () => {
    expect(escapeHtml(`<script>alert("x")</script>&'`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;",
    );
  });
});
