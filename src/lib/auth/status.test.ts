import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveAuthStatus } from "./status.ts";

const CONFIG = {
  authConfigured: true,
  grokOAuthEnabled: true,
  standaloneGoogleEnabled: false,
  explicitlyDisabled: true,
  databaseConfigured: false,
};

describe("public auth status", () => {
  it("masks providers and development fallback when request context is missing", () => {
    let originChecks = 0;
    const status = resolveAuthStatus(null, CONFIG, () => {
      originChecks += 1;
      return true;
    });
    assert.equal(originChecks, 0);
    assert.deepEqual(status, {
      configured: false,
      providers: [],
      explicitlyDisabled: true,
      devFallbackAllowed: false,
      authOriginAllowed: false,
    });
  });

  it("masks a denied request even when OAuth and the dev fallback are configured", () => {
    const status = resolveAuthStatus(
      new Request("https://denied.example.com/"),
      CONFIG,
      () => false,
    );
    assert.equal(status.configured, false);
    assert.equal(status.devFallbackAllowed, false);
    assert.equal(status.authOriginAllowed, false);
    assert.deepEqual(status.providers, []);
  });

  it("returns public setup state only for a validated request", () => {
    const status = resolveAuthStatus(
      new Request("https://jobs.example.com/"),
      CONFIG,
      () => true,
    );
    assert.equal(status.configured, true);
    assert.equal(status.devFallbackAllowed, true);
    assert.equal(status.authOriginAllowed, true);
    assert.deepEqual(status.providers.map((provider) => provider.providerId), [
      "grok-google",
      "grok-x",
    ]);
  });
});
