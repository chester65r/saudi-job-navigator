import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AUTH_ORIGIN_BLOCKED_MESSAGE,
  appPrefixFromAuthBaseURL,
  authBasePath,
  matchAuthRequest,
  normalizeAppPrefix,
  normalizeAuthBaseURL,
  requestAuthBaseURL,
  resolveAppDestination,
  resolveBrowserAuthURLs,
} from "./auth-url.ts";

const PREFIX = "/hds-abc-8080-xyz";
const PREVIEW_HOST = "preview.grokgsac.com";

test("normalizeAuthBaseURL accepts app origins and full auth endpoints", () => {
  assert.equal(normalizeAuthBaseURL("https://jobs.example.com"), "https://jobs.example.com/api/auth");
  assert.equal(normalizeAuthBaseURL("https://jobs.example.com/"), "https://jobs.example.com/api/auth");
  assert.equal(
    normalizeAuthBaseURL("https://jobs.example.com/saudi/"),
    "https://jobs.example.com/saudi/api/auth",
  );
  assert.equal(
    normalizeAuthBaseURL("https://jobs.example.com/saudi/api/auth/"),
    "https://jobs.example.com/saudi/api/auth",
  );
  assert.equal(authBasePath("https://jobs.example.com/saudi"), "/saudi/api/auth");
  assert.equal(appPrefixFromAuthBaseURL("https://jobs.example.com/saudi"), "/saudi");
  assert.equal(appPrefixFromAuthBaseURL("http://localhost:8080"), "");
});

test("normalizeAuthBaseURL rejects ambiguous or credentialed URLs", () => {
  for (const value of [
    "javascript:alert(1)",
    "https://user@example.com/api/auth",
    "https://example.com/api/auth?next=/admin",
    "https://example.com/api/auth#fragment",
    "https://example.com/api/auth/callback/google",
    "https://example.com/bad//prefix",
  ]) {
    assert.throws(() => normalizeAuthBaseURL(value), value);
  }
  for (const value of ["/bad/", "/bad//prefix", "/../admin", "https://example.com"]) {
    assert.throws(() => normalizeAppPrefix(value), value);
  }
});

test("matchAuthRequest recognizes root API and popup endpoints", () => {
  assert.deepEqual(
    matchAuthRequest(new Request("https://jobs.example.com/api/auth/callback/google?state=1")),
    { kind: "api", prefix: "", rootPath: "/api/auth/callback/google" },
  );
  assert.deepEqual(
    matchAuthRequest(new Request("https://jobs.example.com/auth/popup?providerId=google")),
    { kind: "popup", prefix: "", rootPath: "/auth/popup" },
  );
  assert.equal(matchAuthRequest(new Request("https://jobs.example.com/jobs")), null);
});

test("matchAuthRequest recognizes path-based preview callbacks", () => {
  const request = new Request(
    `https://${PREVIEW_HOST}${PREFIX}/api/auth/callback/google?state=1`,
  );
  assert.deepEqual(matchAuthRequest(request), {
    kind: "api",
    prefix: PREFIX,
    rootPath: "/api/auth/callback/google",
  });
  assert.equal(requestAuthBaseURL(request), null);
});

test("matchAuthRequest restores a stripped prefix only when validated", () => {
  const request = new Request(`https://${PREVIEW_HOST}/api/auth/callback/google`, {
    headers: { "x-forwarded-prefix": PREFIX },
  });
  assert.deepEqual(matchAuthRequest(request), {
    kind: "api",
    prefix: PREFIX,
    rootPath: "/api/auth/callback/google",
  });
  // The matcher recognizes the candidate for a deliberate 403, but no auth
  // context or callback URL is derived on a shared path origin.
  assert.equal(requestAuthBaseURL(request), null);

  const wrongHost = new Request("https://jobs.example.com/api/auth/callback/google", {
    headers: { "x-forwarded-prefix": PREFIX },
  });
  assert.equal(matchAuthRequest(wrongHost)?.kind, "invalid");
  const wrongPrefix = new Request(`https://${PREVIEW_HOST}/api/auth/callback/google`, {
    headers: { "x-forwarded-prefix": "/other" },
  });
  assert.equal(matchAuthRequest(wrongPrefix)?.kind, "invalid");
});

test("browser auth refuses shared path origins without disabling UI prefix matching", () => {
  const location = {
    origin: `https://${PREVIEW_HOST}`,
    hostname: PREVIEW_HOST,
    pathname: `${PREFIX}/`,
  };
  assert.throws(() => resolveBrowserAuthURLs(location), new Error(AUTH_ORIGIN_BLOCKED_MESSAGE));
  assert.throws(
    () => resolveBrowserAuthURLs(location, "https://auth.example.com/api/auth"),
    new Error(AUTH_ORIGIN_BLOCKED_MESSAGE),
  );
});

test("eligible custom origins retain mounted browser auth destinations", () => {
  const location = {
    origin: "https://jobs.example.com",
    hostname: "jobs.example.com",
    pathname: "/saudi/",
  };
  const urls = resolveBrowserAuthURLs(location, "https://jobs.example.com/saudi/api/auth");
  assert.deepEqual(urls, {
    authBaseURL: "https://jobs.example.com/saudi/api/auth",
    appOrigin: "https://jobs.example.com",
    appPrefix: "/saudi",
  });
  assert.equal(resolveAppDestination(urls, "/"), "https://jobs.example.com/saudi/");
  assert.equal(
    resolveAppDestination(urls, "/account?tab=profile"),
    "https://jobs.example.com/saudi/account?tab=profile",
  );
  assert.equal(resolveAppDestination(urls, "https://elsewhere.example/path"), "https://elsewhere.example/path");
  assert.throws(() => resolveBrowserAuthURLs(location, "https://auth.example.com/api/auth"));
});

test("custom prefixes require configuration and match popup callbacks", () => {
  const request = new Request("https://jobs.example.com/saudi/auth/popup?done=1");
  assert.equal(matchAuthRequest(request), null);
  assert.deepEqual(matchAuthRequest(request, "/saudi"), {
    kind: "popup",
    prefix: "/saudi",
    rootPath: "/auth/popup",
  });
  assert.equal(requestAuthBaseURL(request, "/saudi"), "https://jobs.example.com/saudi/api/auth");
});
