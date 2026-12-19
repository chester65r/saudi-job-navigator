#!/usr/bin/env node
/**
 * Validate the non-secret structure of an Android Firebase config.
 *
 * This deliberately reports only setup metadata, never API keys or OAuth client
 * IDs. A structurally valid file still needs a real Firebase project, provider
 * configuration, certificate registration, and an on-device sign-in test.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EXPECTED_ANDROID_PACKAGE = "com.aistudio.saudijobnav.qxkmtp";
const PLACEHOLDER_MARKER = "ci-placeholder";

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function hasPlaceholderMarker(value) {
  return text(value).toLowerCase().includes(PLACEHOLDER_MARKER);
}

export function inspectFirebaseConfig(config) {
  const clients = Array.isArray(config?.client) ? config.client : [];
  const client = clients.find(
    (candidate) =>
      text(candidate?.client_info?.android_client_info?.package_name) ===
      EXPECTED_ANDROID_PACKAGE,
  );
  const projectId = text(config?.project_info?.project_id);
  const oauthClients = Array.isArray(client?.oauth_client) ? client.oauth_client : [];
  const webClients = oauthClients.filter(
    (candidate) => Number(candidate?.client_type) === 3 && text(candidate?.client_id),
  );
  const androidClients = oauthClients.filter(
    (candidate) => Number(candidate?.client_type) === 1 && text(candidate?.client_id),
  );
  const apiKeys = Array.isArray(client?.api_key) ? client.api_key : [];
  const hasApiKey = apiKeys.some((candidate) => text(candidate?.current_key));
  const mobileSdkAppId = text(client?.client_info?.mobilesdk_app_id);
  const placeholder = [
    projectId,
    mobileSdkAppId,
    ...oauthClients.map((candidate) => candidate?.client_id),
    ...apiKeys.map((candidate) => candidate?.current_key),
  ].some(hasPlaceholderMarker);

  const errors = [];
  if (!client) {
    errors.push(`No Firebase client matches ${EXPECTED_ANDROID_PACKAGE}.`);
  }
  if (!projectId) errors.push("The Firebase project_id is missing.");
  if (client && !mobileSdkAppId) errors.push("The Firebase mobile SDK app ID is missing.");
  if (client && !hasApiKey) errors.push("The Firebase Android API key is missing.");
  if (client && !placeholder && webClients.length === 0) {
    errors.push(
      "No web OAuth client (client_type 3) was found. Enable Google in Firebase Authentication, then download a fresh google-services.json.",
    );
  }

  return {
    ok: errors.length === 0,
    placeholder,
    projectId: projectId || null,
    packageName: EXPECTED_ANDROID_PACKAGE,
    hasWebOAuthClient: webClients.length > 0,
    hasAndroidOAuthClient: androidClients.length > 0,
    hasApiKey,
    errors,
  };
}

export function inspectFirebaseConfigFile(file) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return {
      ok: false,
      placeholder: false,
      projectId: null,
      packageName: EXPECTED_ANDROID_PACKAGE,
      hasWebOAuthClient: false,
      hasAndroidOAuthClient: false,
      hasApiKey: false,
      errors: [`Could not read valid Firebase JSON at ${file}: ${error.message}`],
    };
  }
  return inspectFirebaseConfig(config);
}

export function firebaseReport(report, { allowPlaceholder = false } = {}) {
  const errors = [...report.errors];
  if (report.placeholder && !allowPlaceholder) {
    errors.push(
      "Placeholder Firebase configuration is compile/UI-test only. Provide the real google-services.json for authentication.",
    );
  }
  return {
    ok: errors.length === 0,
    placeholder: report.placeholder,
    projectId: report.projectId,
    packageName: report.packageName,
    hasWebOAuthClient: report.hasWebOAuthClient,
    hasAndroidOAuthClient: report.hasAndroidOAuthClient,
    hasApiKey: report.hasApiKey,
    errors,
  };
}

function parseArgs(argv) {
  let file = resolve("app/google-services.json");
  let allowPlaceholder = false;
  let modeFile = null;
  let fileSeen = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--allow-placeholder") {
      allowPlaceholder = true;
    } else if (arg === "--mode-file") {
      modeFile = argv[++index];
      if (!modeFile) throw new Error("--mode-file requires a path");
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown argument: ${arg}`);
    } else if (!fileSeen) {
      file = resolve(arg);
      fileSeen = true;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return { file, allowPlaceholder, modeFile };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, errors: [error.message] }));
    process.exitCode = 2;
    return;
  }
  const report = firebaseReport(inspectFirebaseConfigFile(options.file), {
    allowPlaceholder: options.allowPlaceholder,
  });
  if (options.modeFile && report.placeholder) {
    writeFileSync(options.modeFile, "placeholder-ui-only");
  }
  const output = `${JSON.stringify(report)}\n`;
  if (report.ok) process.stdout.write(output);
  else process.stderr.write(output);
  if (!report.ok) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
