import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allowedAuthRequestOrigin,
  assertAllowedAuthRequest,
  AuthRequestOriginError,
  rejectInvalidAuthRequest,
} from "./request-host.server.ts";

const SANDBOX_ID = "example";
const SANDBOX_HOST = "8080-example.e2b.app";
const hosts = [SANDBOX_HOST, "preview.grok.mil", "localhost:*", "127.0.0.1:*"];

function request(host: string, options: { forwardedHost?: string; proto?: string; url?: string } = {}) {
  return new Request(options.url ?? `http://127.0.0.1:8080/api/auth/get-session`, {
    headers: {
      host,
      ...(options.forwardedHost !== undefined ? { "x-forwarded-host": options.forwardedHost } : {}),
      ...(options.proto !== undefined ? { "x-forwarded-proto": options.proto } : {}),
    },
  });
}

describe("auth request host guard", () => {
  it("accepts loopback and the exact allowlisted HTTPS sandbox host", () => {
    assert.equal(rejectInvalidAuthRequest(request("localhost:8080"), hosts, false, SANDBOX_ID), null);
    const proxied = request(SANDBOX_HOST, {
      forwardedHost: SANDBOX_HOST,
      proto: "https",
      url: `https://${SANDBOX_HOST}/api/auth/get-session`,
    });
    assert.equal(rejectInvalidAuthRequest(proxied, hosts, true, SANDBOX_ID), null);
    assert.equal(
      allowedAuthRequestOrigin(proxied, hosts, true, SANDBOX_ID),
      `https://${SANDBOX_HOST}`,
    );
    const defaultPort = request(`${SANDBOX_HOST}:443`, {
      forwardedHost: SANDBOX_HOST,
      proto: "https",
      url: `https://${SANDBOX_HOST}/api/auth/get-session`,
    });
    assert.equal(rejectInvalidAuthRequest(defaultPort, hosts, true, SANDBOX_ID), null);
  });

  it("rejects a forwarded host that does not match the connection Host", () => {
    for (const connectionHost of ["attacker.e2b.app", "localhost:8080", "127.0.0.1:8080"]) {
      const req = request(connectionHost, {
        forwardedHost: SANDBOX_HOST,
        proto: "https",
        url: `https://${SANDBOX_HOST}/api/auth/get-session`,
      });
      assert.equal(
        rejectInvalidAuthRequest(req, hosts, true, SANDBOX_ID)?.status,
        403,
        connectionHost,
      );
    }
  });

  it("rejects unlisted hosts instead of falling back to localhost", () => {
    const response = rejectInvalidAuthRequest(
      request("evil.example.com", { forwardedHost: "evil.example.com", proto: "https" }),
      hosts,
      true,
      SANDBOX_ID,
    );
    assert.equal(response?.status, 403);
  });

  it("rejects cleartext remote previews, malformed hosts, and ambiguous proxies", () => {
    for (const req of [
      request("internal:8080", { forwardedHost: SANDBOX_HOST, proto: "http" }),
      request("localhost:8080", { forwardedHost: `${SANDBOX_HOST},evil.example.com`, proto: "https" }),
      request("localhost:8080", { forwardedHost: `user@${SANDBOX_HOST}`, proto: "https" }),
      request("localhost:8080", { forwardedHost: SANDBOX_HOST, proto: "https,http" }),
      request("localhost:8080", { forwardedHost: SANDBOX_HOST }),
      request("localhost:8080", { proto: "https" }),
      request("localhost:8080", { forwardedHost: "", proto: "https" }),
      request("localhost:8080", { forwardedHost: SANDBOX_HOST, proto: "" }),
    ]) {
      assert.equal(rejectInvalidAuthRequest(req, hosts, true, SANDBOX_ID)?.status, 403);
    }
  });

  it("denies shared path origins even when explicitly allowlisted", () => {
    for (const host of ["preview.grok.genai.mil", "preview.grok.mil", "preview.grokgsac.com"]) {
      const direct = request(host, { url: `https://${host}/hds-abc-8080-xyz/api/auth/get-session` });
      assert.equal(rejectInvalidAuthRequest(direct, [host], false, SANDBOX_ID)?.status, 403, host);
      const forwarded = request(host, { forwardedHost: host, proto: "https" });
      assert.equal(rejectInvalidAuthRequest(forwarded, [host], true, SANDBOX_ID)?.status, 403, host);
      assert.throws(() => assertAllowedAuthRequest(direct), AuthRequestOriginError);
    }
  });

  it("does not allow a wildcard or a different E2B tenant to substitute for the exact host", () => {
    const wrongTenant = request("8080-other.e2b.app", {
      forwardedHost: "8080-other.e2b.app",
      proto: "https",
    });
    assert.equal(
      rejectInvalidAuthRequest(wrongTenant, ["*.e2b.app"], true, SANDBOX_ID)?.status,
      403,
    );
    const noMetadata = request(SANDBOX_HOST, {
      forwardedHost: SANDBOX_HOST,
      proto: "https",
    });
    assert.equal(rejectInvalidAuthRequest(noMetadata, [SANDBOX_HOST], true, "")?.status, 403);
  });

  it("accepts a direct custom HTTPS host without forwarded headers", () => {
    const req = new Request("https://jobs.example.com/saudi/api/auth/get-session", {
      headers: { host: "jobs.example.com" },
    });
    assert.equal(
      allowedAuthRequestOrigin(req, ["jobs.example.com"], false),
      "https://jobs.example.com",
    );
  });

  it("does not trust spoofed forwarded headers unless explicitly enabled", () => {
    const req = request("localhost:8080", {
      forwardedHost: SANDBOX_HOST,
      proto: "https",
      url: `https://${SANDBOX_HOST}/api/auth/get-session`,
    });
    assert.equal(rejectInvalidAuthRequest(req, hosts, false, SANDBOX_ID)?.status, 403);
    assert.equal(allowedAuthRequestOrigin(req, hosts, false, SANDBOX_ID), null);
  });
});
