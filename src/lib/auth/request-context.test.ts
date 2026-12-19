import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInRequestScope } from "../../testing/request-scope.ts";
import {
  assertSameSiteRequest,
  CrossSiteRequestError,
} from "./isolation.server.ts";
import {
  isMissingRequestScopeError,
  MissingRequestContextError,
  requireRequestContext,
  tryGetRequestContext,
} from "./request-context.server.ts";

describe("request context enforcement", () => {
  it("does not classify unrelated framework errors as missing scope", () => {
    assert.equal(isMissingRequestScopeError(
      new Error("No StartEvent found in AsyncLocalStorage. Make sure you are using the function within the server runtime."),
    ), true);
    assert.equal(isMissingRequestScopeError(new Error("database unavailable")), false);
    assert.equal(isMissingRequestScopeError(null), false);
  });

  it("distinguishes missing scope from a non-browser request", async () => {
    assert.equal(tryGetRequestContext(), null);
    assert.throws(() => requireRequestContext(), MissingRequestContextError);
    assert.throws(() => assertSameSiteRequest(), MissingRequestContextError);

    await runInRequestScope((request) => {
      assert.equal(tryGetRequestContext(), request);
      assert.equal(requireRequestContext(), request);
      assert.doesNotThrow(() => assertSameSiteRequest());
    }, {
      headers: { "sec-fetch-site": "none" },
    });
  });

  it("allows top-level GET navigation but rejects scripted cross-site calls", async () => {
    await runInRequestScope(() => {
      assert.doesNotThrow(() => assertSameSiteRequest());
    }, {
      method: "GET",
      headers: {
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document",
      },
    });

    await runInRequestScope(() => {
      assert.throws(() => assertSameSiteRequest(), CrossSiteRequestError);
    }, {
      headers: {
        "sec-fetch-site": "same-site",
        "sec-fetch-mode": "cors",
        "sec-fetch-dest": "empty",
      },
    });
  });
});
