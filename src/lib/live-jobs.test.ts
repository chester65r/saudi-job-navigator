import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fetchListingText,
  isAllowedListingUrl,
} from "./live-jobs.ts";

const LISTING_URL = "https://sa.indeed.com/jobs/viewjob?jk=abc123";
const html = `<!doctype html><html><head><style>body{display:none}</style>
  <script>window.evil = true</script></head><body><main>
  ${"Verified job listing requirements and employer details. ".repeat(4)}
  </main></body></html>`;

function htmlResponse(body = html, init: ResponseInit = {}): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });
}

describe("listing URL allowlist", () => {
  it("accepts HTTPS job-board hosts and their subdomains", () => {
    assert.equal(isAllowedListingUrl(LISTING_URL), true);
    assert.equal(isAllowedListingUrl("https://www.linkedin.com/jobs/view/123"), true);
    assert.equal(isAllowedListingUrl("https://indeed.com:443/jobs/123"), true);
  });

  it("rejects cleartext, credentials, ports, and lookalike hosts", () => {
    for (const url of [
      "http://sa.indeed.com/jobs/123",
      "https://user@sa.indeed.com/jobs/123",
      "https://sa.indeed.com:8443/jobs/123",
      "https://indeed.com.evil.example/jobs/123",
      "https://evil.example/?next=https://indeed.com",
      "javascript:alert(1)",
      "not a URL",
    ]) {
      assert.equal(isAllowedListingUrl(url), false, url);
    }
  });
});

describe("fetchListingText", () => {
  it("removes active content and returns readable listing text", async () => {
    const fetchImpl = (async () => htmlResponse()) as typeof fetch;
    const text = await fetchListingText(LISTING_URL, fetchImpl);
    assert.match(text, /Verified job listing requirements/);
    assert.doesNotMatch(text, /window\.evil|display:none|<main>/);
    assert.ok(text.length <= 1400);
  });

  it("validates relative redirects and follows only allowlisted HTTPS URLs", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (calls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "/jobs/viewjob?jk=redirected" },
        });
      }
      return htmlResponse();
    }) as typeof fetch;

    const text = await fetchListingText(LISTING_URL, fetchImpl);
    assert.match(text, /Verified job listing/);
    assert.deepEqual(calls, [
      LISTING_URL,
      "https://sa.indeed.com/jobs/viewjob?jk=redirected",
    ]);
  });

  it("blocks redirects to internal or unrelated hosts before fetching them", async () => {
    for (const location of [
      "http://169.254.169.254/latest/meta-data",
      "https://evil.example/collect",
      "https://indeed.com.evil.example/collect",
    ]) {
      let calls = 0;
      const fetchImpl = (async () => {
        calls += 1;
        return new Response(null, { status: 302, headers: { location } });
      }) as typeof fetch;
      await assert.rejects(fetchListingText(LISTING_URL, fetchImpl), /This board/);
      assert.equal(calls, 1);
    }
  });

  it("rejects non-HTML responses and declared oversized downloads", async () => {
    await assert.rejects(
      fetchListingText(LISTING_URL, (async () =>
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch),
      /This board/,
    );
    await assert.rejects(
      fetchListingText(LISTING_URL, (async () =>
        htmlResponse("small", {
          headers: {
            "content-type": "text/html",
            "content-length": "2000001",
          },
        })) as typeof fetch),
      /This board/,
    );
  });

  it("caps streamed responses even without a content-length header", async () => {
    const fetchImpl = (async () =>
      htmlResponse("x".repeat(2_000_001), {
        headers: { "content-type": "text/html" },
      })) as typeof fetch;
    await assert.rejects(fetchListingText(LISTING_URL, fetchImpl), /This board/);
  });

  it("stops after a bounded number of redirects", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `/jobs/redirect-${calls}` },
      });
    }) as typeof fetch;
    await assert.rejects(fetchListingText(LISTING_URL, fetchImpl), /This board/);
    assert.equal(calls, 4);
  });
});
