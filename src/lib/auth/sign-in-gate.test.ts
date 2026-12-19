import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveAuthConfiguration,
  resolveBrowserAuthPolicy,
  resolveSignInGateState,
  resolveUserForAuthStatus,
} from "./sign-in-gate.ts";
import {
  createPublicAuthHostPolicy,
  type PublicAuthHostPolicy,
} from "./host-policy.ts";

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

describe("createPublicAuthHostPolicy", () => {
  it("removes shared-origin wildcards without dropping unrelated custom domains", () => {
    const filtered = createPublicAuthHostPolicy({
      allowedHosts: "jobs.example.com,*.example.org,*.grok.mil,preview.grok.genai.mil",
      baseURL: "https://base.example.com",
    });
    assert.deepEqual(filtered.allowedHosts, [
      "jobs.example.com",
      "*.example.org",
      "base.example.com",
      "localhost:*",
      "127.0.0.1:*",
      "[::1]:*",
    ]);
  });

  it("rejects an explicit shared path-preview base URL", () => {
    assert.throws(
      () => createPublicAuthHostPolicy({ baseURL: "https://preview.grok.mil" }),
      /shared path-preview origin/,
    );
  });
});

describe("resolveBrowserAuthPolicy", () => {
  const policy = createPublicAuthHostPolicy({
    sandboxId: "example",
    allowedHosts: "jobs.example.com,*.example.org",
    baseURL: "https://base.example.com",
  });
  const blocked = {
    authOriginAllowed: false,
    authEnabled: false,
    devFallbackAllowed: false,
  };
  const location = (host: string, protocol = "https:") => ({ host, protocol });

  it("never enables auth or the development identity on shared path origins", () => {
    const sharedPolicy: PublicAuthHostPolicy = {
      allowedHosts: [...policy.allowedHosts, "preview.grok.mil"],
      sandboxHostname: policy.sandboxHostname,
    };
    for (const host of [
      "preview.grok.genai.mil",
      "preview.grok.mil",
      "preview.grokgsac.com",
    ]) {
      assert.deepEqual(
        resolveBrowserAuthPolicy(false, location(host), sharedPolicy),
        blocked,
      );
      assert.deepEqual(
        resolveBrowserAuthPolicy(true, location(host), sharedPolicy),
        blocked,
      );
    }
  });

  it("accepts only the exact E2B tenant even with a wildcard allowlist", () => {
    const wildcardPolicy: PublicAuthHostPolicy = {
      allowedHosts: ["*.e2b.app"],
      sandboxHostname: "8080-example.e2b.app",
    };
    assert.deepEqual(
      resolveBrowserAuthPolicy(
        false,
        location("8080-other.e2b.app"),
        wildcardPolicy,
      ),
      blocked,
    );
    assert.deepEqual(
      resolveBrowserAuthPolicy(true, location("8080-example.e2b.app"), wildcardPolicy),
      { authOriginAllowed: true, authEnabled: false, devFallbackAllowed: true },
    );
  });

  it("rejects unlisted hosts and cleartext remote origins", () => {
    assert.deepEqual(
      resolveBrowserAuthPolicy(true, location("evil.example.net"), policy),
      blocked,
    );
    assert.deepEqual(
      resolveBrowserAuthPolicy(false, location("jobs.example.com", "http:"), policy),
      blocked,
    );
    assert.deepEqual(resolveBrowserAuthPolicy(false, undefined, policy), blocked);
  });

  it("separates the explicit auth-off flag from origin eligibility", () => {
    assert.deepEqual(
      resolveBrowserAuthPolicy(true, location("localhost:8080", "http:"), policy),
      { authOriginAllowed: true, authEnabled: false, devFallbackAllowed: true },
    );
    assert.deepEqual(
      resolveBrowserAuthPolicy(false, location("jobs.example.com:443"), policy),
      { authOriginAllowed: true, authEnabled: true, devFallbackAllowed: false },
    );
    assert.deepEqual(
      resolveBrowserAuthPolicy(false, location("app.example.org"), policy),
      { authOriginAllowed: true, authEnabled: true, devFallbackAllowed: false },
    );
  });
});

describe("resolveUserForAuthStatus", () => {
  const devUser = { id: "dev-user" };
  const realUser = { id: "real-user" };
  const disabledStatus = {
    configured: false,
    explicitlyDisabled: true,
    devFallbackAllowed: true,
    authOriginAllowed: true,
  };
  const disabledBrowserPolicy = {
    authOriginAllowed: true,
    authEnabled: false,
    devFallbackAllowed: true,
  };

  it("keeps identity pending during SSR/status loading and fails closed on errors", () => {
    assert.deepEqual(resolveUserForAuthStatus({
      statusLoading: true,
      statusError: false,
      status: disabledStatus,
      browserPolicy: disabledBrowserPolicy,
      sessionState: { user: realUser, isPending: false },
      devUser,
    }), { user: null, isPending: true });
    assert.deepEqual(resolveUserForAuthStatus({
      statusLoading: false,
      statusError: true,
      status: null,
      browserPolicy: disabledBrowserPolicy,
      sessionState: { user: realUser, isPending: false },
      devUser,
    }), { user: null, isPending: false });
  });

  it("requires server approval before exposing the development identity", () => {
    assert.deepEqual(resolveUserForAuthStatus({
      statusLoading: false,
      statusError: false,
      status: { ...disabledStatus, authOriginAllowed: false, devFallbackAllowed: false },
      browserPolicy: disabledBrowserPolicy,
      sessionState: { user: null, isPending: false },
      devUser,
    }), { user: null, isPending: false });
    assert.deepEqual(resolveUserForAuthStatus({
      statusLoading: false,
      statusError: false,
      status: disabledStatus,
      browserPolicy: disabledBrowserPolicy,
      sessionState: { user: null, isPending: false },
      devUser,
    }), { user: devUser, isPending: false });
  });

  it("uses a real session only when auth-on flags agree", () => {
    const enabledStatus = {
      configured: true,
      explicitlyDisabled: false,
      devFallbackAllowed: false,
      authOriginAllowed: true,
    };
    const enabledBrowserPolicy = {
      authOriginAllowed: true,
      authEnabled: true,
      devFallbackAllowed: false,
    };
    assert.deepEqual(resolveUserForAuthStatus({
      statusLoading: false,
      statusError: false,
      status: enabledStatus,
      browserPolicy: enabledBrowserPolicy,
      sessionState: { user: realUser, isPending: false },
      devUser,
    }), { user: realUser, isPending: false });
    assert.deepEqual(resolveUserForAuthStatus({
      statusLoading: false,
      statusError: false,
      status: enabledStatus,
      browserPolicy: disabledBrowserPolicy,
      sessionState: { user: realUser, isPending: false },
      devUser,
    }), { user: null, isPending: false });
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
