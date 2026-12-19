import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPECTED_ANDROID_PACKAGE,
  firebaseReport,
  inspectFirebaseConfig,
} from "./check-firebase-config.mjs";

function config(overrides = {}) {
  return {
    project_info: { project_id: "dawam-real-project" },
    client: [
      {
        client_info: {
          mobilesdk_app_id: "1:123456789012:android:realapp",
          android_client_info: { package_name: EXPECTED_ANDROID_PACKAGE },
        },
        oauth_client: [
          { client_id: "real-web-client.apps.googleusercontent.com", client_type: 3 },
        ],
        api_key: [{ current_key: "real-api-key-that-must-not-be-printed" }],
      },
    ],
    ...overrides,
  };
}

test("accepts a matching real Android client with a web OAuth client", () => {
  const report = firebaseReport(inspectFirebaseConfig(config()));
  assert.equal(report.ok, true);
  assert.equal(report.placeholder, false);
  assert.equal(report.hasWebOAuthClient, true);
  assert.equal(report.packageName, EXPECTED_ANDROID_PACKAGE);
});

test("rejects a client for a different Android package", () => {
  const value = config();
  value.client[0].client_info.android_client_info.package_name = "com.example.other";
  const report = firebaseReport(inspectFirebaseConfig(value));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /No Firebase client matches/);
});

test("identifies placeholder configuration without treating it as login-ready", () => {
  const value = config({ project_info: { project_id: "ci-placeholder" } });
  value.client[0].oauth_client[0].client_id = "123-ci-placeholder.apps.googleusercontent.com";
  value.client[0].api_key[0].current_key = "ci-placeholder-not-a-real-api-key";
  const inspection = inspectFirebaseConfig(value);
  assert.equal(inspection.placeholder, true);
  assert.equal(firebaseReport(inspection).ok, false);
  assert.equal(firebaseReport(inspection, { allowPlaceholder: true }).ok, true);
});

test("requires a web OAuth client for a real login-capable config", () => {
  const value = config();
  value.client[0].oauth_client = [];
  const report = firebaseReport(inspectFirebaseConfig(value));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /web OAuth client/);
});

test("reports setup metadata but never API keys or OAuth client IDs", () => {
  const report = firebaseReport(inspectFirebaseConfig(config()));
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("real-api-key-that-must-not-be-printed"), false);
  assert.equal(serialized.includes("real-web-client.apps.googleusercontent.com"), false);
  assert.equal(serialized.includes("dawam-real-project"), true);
});
