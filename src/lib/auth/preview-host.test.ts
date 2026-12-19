import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  betterAuthPreviewHosts,
  configuredAuthHostPatterns,
  excludesSharedPathPreviewOrigins,
  isE2BPreviewHostname,
  isExpectedSandboxHostname,
  isLivePreviewHostname,
  isSharedPathPreviewHostname,
  PREVIEW_HOST_PATTERNS,
  sandboxPreviewHostname,
  withBetterAuthHostVariants,
  withTrailingDotHostVariants,
} from "./preview-host.ts";

describe("preview host policy", () => {
  it("adds only DNS-equivalent trailing-dot variants for Better Auth", () => {
    assert.deepEqual(
      withTrailingDotHostVariants([
        "jobs.example.com",
        "jobs.example.com:8443",
        "*.example.org",
        "localhost:*",
        "127.0.0.1:*",
        "[::1]:*",
      ]),
      [
        "jobs.example.com",
        "jobs.example.com:8443",
        "*.example.org",
        "localhost:*",
        "127.0.0.1:*",
        "[::1]:*",
        "jobs.example.com.",
        "jobs.example.com.:8443",
        "*.example.org.",
        "localhost.:*",
      ],
    );
  });

  it("aligns wildcard and explicit default ports with Better Auth", () => {
    const variants = withBetterAuthHostVariants([
      "localhost:*",
      "[::1]:*",
      "jobs.example.com:443",
      "jobs.example.com",
    ]);
    assert.equal(variants.includes("localhost"), true);
    assert.equal(variants.includes("localhost."), true);
    assert.equal(variants.includes("[::1]"), true);
    assert.equal(variants.includes("jobs.example.com"), true);
    assert.equal(variants.includes("jobs.example.com."), true);
    assert.equal(variants.includes("jobs.example.com:80"), true);
    assert.equal(variants.includes("jobs.example.com:443"), true);
    assert.equal(variants.includes("jobs.example.com.:443"), true);
  });

  it("keeps UI preview hosts separate from auth-eligible hosts", () => {
    for (const host of [
      "8080-example.e2b.app",
      "app.grok-sandbox.com",
      "preview.grok.genai.mil",
      "preview.grok.mil",
      "preview.grokgsac.com",
    ]) {
      assert.equal(isLivePreviewHostname(host), true, host);
    }
    assert.equal(PREVIEW_HOST_PATTERNS.includes(".e2b.app"), true);
    assert.equal(PREVIEW_HOST_PATTERNS.includes("preview.grok.mil"), true);
    assert.deepEqual(betterAuthPreviewHosts("example"), ["8080-example.e2b.app"]);
    assert.deepEqual(betterAuthPreviewHosts(), []);
    assert.equal(betterAuthPreviewHosts("example").includes("*.e2b.app"), false);
    assert.equal(betterAuthPreviewHosts("example").includes("preview.grok.mil"), false);
  });

  it("derives only the exact sandbox hostname and rejects invalid metadata", () => {
    assert.equal(sandboxPreviewHostname("Example"), "8080-example.e2b.app");
    assert.equal(isExpectedSandboxHostname("8080-example.e2b.app", "example"), true);
    assert.equal(isExpectedSandboxHostname("8080-other.e2b.app", "example"), false);
    assert.equal(isExpectedSandboxHostname("example.e2b.app", "example"), false);
    assert.equal(isE2BPreviewHostname("8080-example.e2b.app"), true);
    assert.equal(isE2BPreviewHostname("e2b.app"), false);
    for (const id of [undefined, "", "bad_id", "-bad", "bad-", "a".repeat(64)]) {
      assert.equal(sandboxPreviewHostname(id), null, String(id));
    }
  });

  it("identifies all shared path origins without disabling their UI rewrites", () => {
    for (const host of [
      "preview.grok.genai.mil",
      "Preview.Grok.Mil.",
      "preview.grokgsac.com",
    ]) {
      assert.equal(isSharedPathPreviewHostname(host), true, host);
    }
    assert.equal(isSharedPathPreviewHostname("app.grok-sandbox.com"), false);
    assert.equal(isSharedPathPreviewHostname("preview.grok.mil.evil.test"), false);
  });

  it("filters exact and wildcard patterns that cover shared path origins", () => {
    const patterns = configuredAuthHostPatterns([
      "jobs.example.com",
      "*.example.org",
      "grok.mil",
      "*.grok.mil.evil.test",
      "preview.grok.mil",
      "preview.grok.genai.mil:443",
      "*.grok.mil",
      "*.genai.mil:443",
      "*.grokgsac.com",
      "*.mil",
    ].join(","));
    assert.deepEqual(patterns.filter(excludesSharedPathPreviewOrigins), [
      "jobs.example.com",
      "*.example.org",
      "grok.mil",
      "*.grok.mil.evil.test",
    ]);
  });

  it("fails closed for bare, embedded, and malformed wildcard patterns", () => {
    for (const pattern of [
      "*",
      "*:443",
      "foo*",
      "*.",
      "?",
      "preview.grok.mil?",
      "*.grok.mil?",
      "*.example.org:*",
      "*.example.org:?",
      "jobs.example.com:*",
      "jobs.example.com:?",
    ]) {
      assert.equal(excludesSharedPathPreviewOrigins(pattern), false, pattern);
    }
    assert.equal(excludesSharedPathPreviewOrigins("*.example.org:443"), true);
    assert.equal(excludesSharedPathPreviewOrigins("*.grok.mil:443"), false);
    assert.throws(() => configuredAuthHostPatterns("*"), /Invalid/);
    assert.throws(() => configuredAuthHostPatterns("*:443"), /Invalid/);
  });

  it("rejects lookalikes, parent domains, credentials, and ports", () => {
    for (const host of [
      "e2b.app",
      "e2b.app.example.com",
      "example.e2b.app.evil.test",
      "preview.grok.mil.evil.test",
      "user@preview.grok.mil",
      "preview.grok.mil:8080",
      "localhost",
    ]) {
      assert.equal(isLivePreviewHostname(host), false, host);
    }
  });
});
