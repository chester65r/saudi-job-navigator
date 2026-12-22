import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allowedAuthRequestOrigin,
  assertAllowedAuthRequest,
  canonicalizeAuthRequest,
  AuthRequestOriginError,
  rejectInvalidAuthRequest,
} from "./request-host.server.ts";

const SANDBOX_ID = "example";
const SANDBOX_HOST = "8080-example.e2b.app";
const hosts = [SANDBOX_HOST, "preview.grok.mil", "localhost:*", "127.0.0.1:*"];

function request(host: string, options: {
  forwardedHost?: string;
  proto?: string;
  url?: string;
  origin?: string;
} = {}) {
  return new Request(options.url ?? `http://127.0.0.1:8080/api/auth/get-session`, {
    headers: {
      host,
      ...(options.forwardedHost !== undefined ? { "x-forwarded-host": options.forwardedHost } : {}),
      ...(options.proto !== undefined ? { "x-forwarded-proto": options.proto } : {}),
      ...(options.origin !== undefined ? { origin: options.origin } : {}),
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

  it("rejects ambiguous raw hosts before URL normalization can hide them", () => {
    for (const host of [
      "jobs..example.com",
      ".jobs.example.com",
      "foo_bar.example.com",
      "%6aobs.example.com",
      "127.1",
      "2130706433",
      "0x7f000001",
      "jobs.example.com:0",
    ]) {
      const req = new Request(`https://${host}/api/auth/get-session`, {
        headers: { host },
      });
      assert.equal(
        rejectInvalidAuthRequest(req, ["*"], false, "")?.status,
        403,
        host,
      );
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

  it("denies shared path Origin headers despite a valid Host and covering wildcard", () => {
    const allowedHosts = [
      "jobs.example.com",
      "*.grok.mil",
      "*.genai.mil",
      "*.grokgsac.com",
    ];
    for (const origin of [
      "https://preview.grok.mil",
      "https://preview.grok.genai.mil:443",
      "https://PREVIEW.GROKGSAC.COM.",
    ]) {
      const req = request("jobs.example.com", {
        url: "https://jobs.example.com/api/auth/get-session",
        origin,
      });
      assert.equal(
        allowedAuthRequestOrigin(req, allowedHosts, false, SANDBOX_ID),
        null,
        origin,
      );
    }

    const sameOrigin = request("jobs.example.com", {
      url: "https://jobs.example.com/api/auth/get-session",
      origin: "https://jobs.example.com",
    });
    assert.equal(
      allowedAuthRequestOrigin(sameOrigin, allowedHosts, false, SANDBOX_ID),
      "https://jobs.example.com",
    );
  });

  it("rejects malformed or non-HTTP Origin headers fail-closed", () => {
    for (const origin of [
      "null",
      "https://user@jobs.example.com",
      "javascript://jobs.example.com",
      "https://jobs.example.com/path",
    ]) {
      const req = request("jobs.example.com", {
        url: "https://jobs.example.com/api/auth/get-session",
        origin,
      });
      assert.equal(
        allowedAuthRequestOrigin(req, ["jobs.example.com"], false, SANDBOX_ID),
        null,
        origin,
      );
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

  it("matches normalized case, default ports, and trailing dots against the allowlist", () => {
    for (const [host, origin] of [
      ["JOBS.EXAMPLE.COM", "https://jobs.example.com"],
      ["jobs.example.com:443", "https://jobs.example.com"],
      ["jobs.example.com.", "https://jobs.example.com."],
      ["JOBS.EXAMPLE.COM.:443", "https://jobs.example.com."],
    ]) {
      const req = new Request(`${origin}/api/auth/get-session`, {
        headers: { host },
      });
      assert.equal(
        allowedAuthRequestOrigin(req, ["jobs.example.com"], false),
        origin,
        host,
      );
    }

    const nonDefaultPort = new Request(
      "https://jobs.example.com.:8443/api/auth/get-session",
      { headers: { host: "JOBS.EXAMPLE.COM.:8443" } },
    );
    assert.equal(
      allowedAuthRequestOrigin(nonDefaultPort, ["jobs.example.com:8443"], false),
      "https://jobs.example.com.:8443",
    );
  });

  it("canonicalizes the URL and transport headers without changing the public origin", async () => {
    const defaultPort = new Request(
      "http://127.0.0.1:8080/api/auth/get-session?probe=1",
      { headers: { host: "LOCALHOST:80" }, method: "POST", body: "payload" },
    );
    const canonicalDefaultPort = canonicalizeAuthRequest(
      defaultPort,
      "/api/auth/get-session",
      { allowedHosts: ["localhost:*"], trustProxyHeaders: false, sandboxId: "" },
    );
    assert.ok(canonicalDefaultPort);
    assert.equal(canonicalDefaultPort.url, "http://localhost/api/auth/get-session?probe=1");
    assert.equal(canonicalDefaultPort.headers.get("host"), "localhost");
    assert.equal(await canonicalDefaultPort.text(), "payload");

    const trailingDot = new Request(
      "https://jobs.example.com./api/auth/get-session?probe=1",
      {
        headers: {
          host: "JOBS.EXAMPLE.COM.:443",
          "x-forwarded-host": "JOBS.EXAMPLE.COM.:443",
          "x-forwarded-proto": "https",
        },
      },
    );
    const canonicalTrailingDot = canonicalizeAuthRequest(
      trailingDot,
      "/api/auth/get-session",
      { allowedHosts: ["jobs.example.com"], trustProxyHeaders: true, sandboxId: "" },
    );
    assert.ok(canonicalTrailingDot);
    assert.equal(
      canonicalTrailingDot.url,
      "https://jobs.example.com./api/auth/get-session?probe=1",
    );
    assert.equal(canonicalTrailingDot.headers.get("host"), "jobs.example.com.");
    assert.equal(canonicalTrailingDot.headers.get("x-forwarded-host"), "jobs.example.com.");
    assert.equal(canonicalTrailingDot.headers.get("x-forwarded-proto"), "https");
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
