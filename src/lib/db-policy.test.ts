import assert from "node:assert/strict";
import { it } from "node:test";
import { isDatabaseMissing } from "./db-policy.ts";

const base = {
  databaseUrl: undefined,
  nodeEnv: "production",
  authEnabled: undefined,
  allowEphemeral: undefined,
};

it("refuses the in-memory database in production", () => {
  assert.equal(isDatabaseMissing(base), true);
  assert.equal(isDatabaseMissing({ ...base, databaseUrl: "   " }), true);
  assert.equal(isDatabaseMissing({ ...base, authEnabled: "true" }), true);
});

it("allows a real database, development, and explicit demos", () => {
  assert.equal(isDatabaseMissing({ ...base, databaseUrl: "postgres://db" }), false);
  assert.equal(isDatabaseMissing({ ...base, nodeEnv: "development" }), false);
  assert.equal(isDatabaseMissing({ ...base, nodeEnv: undefined }), false);
  assert.equal(isDatabaseMissing({ ...base, authEnabled: "false" }), false);
  assert.equal(isDatabaseMissing({ ...base, allowEphemeral: "true" }), false);
});
