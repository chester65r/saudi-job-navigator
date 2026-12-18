#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const PORT = Number(process.env.E2E_PORT || 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms`);
}

const server = spawn(
  "node",
  ["scripts/with-app-env.mjs", "vite", "dev", "--host", "127.0.0.1", "--port", String(PORT)],
  { stdio: "ignore", env: { ...process.env, VITE_AUTH_ENABLED: "false" } },
);

import { existsSync } from "node:fs";

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    const sysChrome = process.env.CHROME_PATH || "/usr/bin/google-chrome";
    if (existsSync(sysChrome)) {
      return await chromium.launch({ headless: true, executablePath: sysChrome });
    }
    throw err;
  }
}

let browser;
try {
  await waitForServer(BASE_URL);
  browser = await launchBrowser();
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() >= 400) {
      console.error(`HTTP ${res.status()} on ${res.url()}`);
    }
  });

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Track" }).click();
  await page.getByRole("heading", { name: "Track" }).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Analyze AI" }).click();
  await page.getByText(/Pipeline Health:/i).waitFor({ timeout: 15000 });

  assert.deepEqual(pageErrors, []);
  console.log("E2E smoke passed: Pipeline AI analysis rendered cleanly.");
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
