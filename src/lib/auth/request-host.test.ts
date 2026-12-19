import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allowedAuthRequestOrigin,
  rejectInvalidAuthRequest,
} from "./request-host.server.ts";

const hosts = ["*.e2b.app", "preview.grok.mil", "localhost:*", "127.0.0.1:*"];

function request(host: string, options: { forwardedHost?: string; proto?: string; url?: string } = {}) {
  return new Request(options.url ?? `http://127.0.0.1:8080/api/auth/get-session`, {
    headers: {
      host,
      ...(options.forwardedHost ? { "x-forwarded-host": options.forwardedHost } : {}),
      ...(options.proto ? { "x-forwarded-proto": options.proto } : {}),
    },
  });
}

describe("auth request host guard", () => {
  it("accepts loopback and allowlisted HTTPS preview hosts", () => {
    assert.equal(rejectInvalidAuthRequest(request("localhost:8080"), hosts), null);
    const proxied = request("internal:8080", {
      forwardedHost: "8080-example.e2b.app",
      proto: "https",
      url: "https://8080-example.e2b.app/api/auth/get-session",
    });
    assert.equal(rejectInvalidAuthRequest(proxied, hosts, true), null);
    assert.equal(
      allowedAuthRequestOrigin(proxied, hosts, true),
      "https://8080-example.e2b.app",
    );
  });

  it("rejects unlisted hosts instead of falling back to localhost", () => {
    const response = rejectInvalidAuthRequest(
      request("localhost:8080", { forwardedHost: "evil.example.com", proto: "https" }),
      hosts,
      true,
    );
    assert.equal(response?.status, 403);
  });

  it("rejects cleartext remote previews, malformed hosts, and ambiguous proxies", () => {
    for (const req of [
      request("internal:8080", { forwardedHost: "8080-example.e2b.app", proto: "http" }),
      request("localhost:8080", { forwardedHost: "good.e2b.app,evil.example.com", proto: "https" }),
      request("localhost:8080", { forwardedHost: "user@good.e2b.app", proto: "https" }),
      request("localhost:8080", { forwardedHost: "good.e2b.app", proto: "https,http" }),
      request("localhost:8080", { forwardedHost: "good.e2b.app" }),
      request("localhost:8080", { proto: "https" }),
    ]) {
      assert.equal(rejectInvalidAuthRequest(req, hosts, true)?.status, 403);
    }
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
      forwardedHost: "good.e2b.app",
      proto: "https",
      url: "https://good.e2b.app/api/auth/get-session",
    });
    assert.equal(rejectInvalidAuthRequest(req, hosts, false)?.status, 403);
    assert.equal(allowedAuthRequestOrigin(req, hosts, false), null);
  });
});
