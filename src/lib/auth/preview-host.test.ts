import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  betterAuthPreviewHosts,
  isLivePreviewHostname,
  PREVIEW_HOST_PATTERNS,
} from "./preview-host.ts";

describe("preview host allowlist", () => {
  it("covers Arena, Grok sandbox, and existing path-based preview hosts", () => {
    for (const host of [
      "8080-example.e2b.app",
      "app.grok-sandbox.com",
      "preview.grok.genai.mil",
      "preview.grok.mil",
      "preview.grokgsac.com",
    ]) {
      assert.equal(isLivePreviewHostname(host), true, host);
    }
    assert.equal(betterAuthPreviewHosts().includes("*.e2b.app"), true);
    assert.equal(betterAuthPreviewHosts().includes("preview.grok.mil"), true);
    assert.equal(PREVIEW_HOST_PATTERNS.includes(".e2b.app"), true);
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
