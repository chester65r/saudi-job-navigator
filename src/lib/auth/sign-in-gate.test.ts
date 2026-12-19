import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveAuthConfiguration,
  resolveBrowserAuthPolicy,
  resolveSignInGateState,
} from "./sign-in-gate.ts";

describe("resolveAuthConfiguration", () => {
  it("allows the explicit local dev fallback only without a real database", () => {
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: false,
        explicitlyDisabled: true,
        devFallbackAllowed: true,
        authOriginAllowed: true,
      }),
      { configured: true, devFallbackBlocked: false, authOriginAllowed: true },
    );
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: false,
        explicitlyDisabled: true,
        devFallbackAllowed: false,
        authOriginAllowed: true,
      }),
      { configured: false, devFallbackBlocked: true, authOriginAllowed: true },
    );
  });

  it("does not treat missing OAuth configuration as a usable dev fallback", () => {
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: false,
        explicitlyDisabled: false,
        devFallbackAllowed: false,
        authOriginAllowed: true,
      }),
      { configured: false, devFallbackBlocked: false, authOriginAllowed: true },
    );
  });

  it("fails closed when the server reports a forbidden auth origin", () => {
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: true,
        explicitlyDisabled: true,
        devFallbackAllowed: true,
        authOriginAllowed: false,
      }),
      { configured: false, devFallbackBlocked: false, authOriginAllowed: false },
    );
  });
});

describe("resolveBrowserAuthPolicy", () => {
  it("never enables auth or the development identity on shared path origins", () => {
    for (const hostname of [
      "preview.grok.genai.mil",
      "preview.grok.mil",
      "preview.grokgsac.com",
    ]) {
      assert.deepEqual(resolveBrowserAuthPolicy(false, hostname), {
        authOriginAllowed: false,
        authEnabled: false,
        devFallbackAllowed: false,
      });
      assert.deepEqual(resolveBrowserAuthPolicy(true, hostname), {
        authOriginAllowed: false,
        authEnabled: false,
        devFallbackAllowed: false,
      });
    }
  });

  it("separates the explicit auth-off flag from origin eligibility", () => {
    assert.deepEqual(resolveBrowserAuthPolicy(true, "localhost"), {
      authOriginAllowed: true,
      authEnabled: false,
      devFallbackAllowed: true,
    });
    assert.deepEqual(resolveBrowserAuthPolicy(false, "localhost"), {
      authOriginAllowed: true,
      authEnabled: true,
      devFallbackAllowed: false,
    });
    assert.deepEqual(resolveBrowserAuthPolicy(false, undefined), {
      authOriginAllowed: false,
      authEnabled: false,
      devFallbackAllowed: false,
    });
  });
});

describe("resolveSignInGateState", () => {
  it("is pending while the session check is in flight, user or not", () => {
    assert.equal(
      resolveSignInGateState({ isPending: true, hasUser: false }),
      "pending",
    );
    assert.equal(
      resolveSignInGateState({ isPending: true, hasUser: true }),
      "pending",
    );
  });

  it("is signed_in once a user is present", () => {
    assert.equal(
      resolveSignInGateState({ isPending: false, hasUser: true }),
      "signed_in",
    );
  });

  it("is signed_out only after the check resolved with no user", () => {
    assert.equal(
      resolveSignInGateState({ isPending: false, hasUser: false }),
      "signed_out",
    );
  });
});
