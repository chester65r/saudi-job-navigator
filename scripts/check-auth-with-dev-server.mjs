#!/usr/bin/env node
/** Run the auth invariant against a temporary, correctly wrapped dev server. */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_ENV_ROUTE } from "./app-env-plugin.mjs";
import {
  buildAuthEnabled,
  compareAuthInvariant,
  probeDevAuthEnabled,
} from "./check-auth-invariant.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.AUTH_CHECK_PORT || 8080);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error(
    `AUTH_CHECK_PORT must be a valid TCP port, received ${process.env.AUTH_CHECK_PORT}`,
  );
}
const origin = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [
    join(root, "scripts", "with-app-env.mjs"),
    process.execPath,
    join(root, "node_modules", "vite", "bin", "vite.js"),
    "dev",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--strictPort",
    "--bypass-lock",
  ],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
);

let serverOutput = "";
const appendServerOutput = (chunk) => {
  serverOutput = `${serverOutput}${chunk}`.slice(-20_000);
};
server.stdout.on("data", appendServerOutput);
server.stderr.on("data", appendServerOutput);
const logs = () => serverOutput;

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastProbe = "no response";
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`Dev server exited before becoming ready (${lastProbe}):\n${logs()}`);
    }
    try {
      const response = await fetch(new URL(APP_ENV_ROUTE, origin), {
        signal: AbortSignal.timeout(2_000),
      });
      const body = await response.text();
      lastProbe = `HTTP ${response.status}: ${body.slice(0, 500)}`;
      if (response.ok) return;
    } catch (error) {
      const message = error?.message || String(error);
      lastProbe = error?.cause?.message ? `${message}: ${error.cause.message}` : message;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Dev server did not start within ${timeoutMs}ms (last probe: ${lastProbe}):\n${logs()}`,
  );
}

async function stopServer() {
  if (server.exitCode !== null || server.signalCode !== null) return;
  await new Promise((resolve) => {
    const force = setTimeout(() => server.kill("SIGKILL"), 3_000);
    const done = setTimeout(resolve, 5_000);
    server.once("exit", () => {
      clearTimeout(force);
      clearTimeout(done);
      resolve();
    });
    server.kill("SIGTERM");
  });
}

try {
  await waitForServer();
  const result = compareAuthInvariant({
    devAuthEnabled: await probeDevAuthEnabled(origin),
    buildAuthEnabled: buildAuthEnabled(root),
  });
  if (result.status === "ok") {
    console.log(result.message);
  } else {
    console.error(result.message);
    process.exitCode = result.status === "diverged" ? 1 : 2;
  }
} catch (error) {
  console.error(`[auth-invariant] ${error?.message || error}`);
  process.exitCode = 2;
} finally {
  await stopServer();
}
