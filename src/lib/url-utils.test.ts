import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isAllowedJobBoardUrl,
  safeExternalUrl,
  secureExternalUrl,
} from "./url-utils.ts";

test("safeExternalUrl accepts normal public HTTPS URLs", () => {
  for (const value of [
    "https://example.com/jobs/1",
    "https://sa.indeed.com/jobs?q=sales",
    "https://example.com:443/jobs",
  ]) {
    assert.equal(secureExternalUrl(value)?.protocol, "https:");
    assert.ok(safeExternalUrl(value).startsWith("https://"));
  }
});

test("safeExternalUrl rejects malformed hosts, credentials, ports, and other schemes", () => {
  for (const value of [
    "javascript:alert(1)",
    "http://example.com/job",
    "https://user@example.com/job",
    "https://example.com:444/job",
    "https://localhost/job",
    "https://127.0.0.1/job",
    "https://example..com/job",
    "https://-example.com/job",
    "https://example-.com/job",
    "https:///missing-host",
  ]) {
    assert.equal(secureExternalUrl(value), null, value);
    assert.equal(safeExternalUrl(value), "", value);
  }
});

test("safeExternalUrl validates the fallback and does not create opener access", () => {
  assert.equal(safeExternalUrl("bad", "https://www.linkedin.com/feed/"), "https://www.linkedin.com/feed/");
  assert.equal(safeExternalUrl("bad", "javascript:alert(1)"), "");
});

test("job-board fetching requires an exact host or subdomain, not a lookalike", () => {
  assert.equal(isAllowedJobBoardUrl("https://www.linkedin.com/jobs/"), true);
  assert.equal(isAllowedJobBoardUrl("https://sa.indeed.com/jobs"), true);
  for (const value of [
    "https://linkedin.com.example.com/jobs",
    "https://example.com/linkedin.com",
    "https://linkedin.com@evil.example/jobs",
    "https://evil.example/jobs",
  ]) {
    assert.equal(isAllowedJobBoardUrl(value), false, value);
  }
});
