import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveAuthConfiguration, resolveSignInGateState } from "./sign-in-gate.ts";

describe("resolveAuthConfiguration", () => {
  it("allows the explicit local dev fallback only without a real database", () => {
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: false,
        explicitlyDisabled: true,
        devFallbackAllowed: true,
      }),
      { configured: true, devFallbackBlocked: false },
    );
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: false,
        explicitlyDisabled: true,
        devFallbackAllowed: false,
      }),
      { configured: false, devFallbackBlocked: true },
    );
  });

  it("does not treat missing OAuth configuration as a usable dev fallback", () => {
    assert.deepEqual(
      resolveAuthConfiguration({
        configured: false,
        explicitlyDisabled: false,
        devFallbackAllowed: false,
      }),
      { configured: false, devFallbackBlocked: false },
    );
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
