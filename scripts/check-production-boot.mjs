#!/usr/bin/env node
/**
 * Start the built Vercel function with no DATABASE_URL and prove it stays up.
 *
 * A missing database must produce the "not configured" notice, never a crashed
 * function (Vercel's 500 page). Run `npm run build` first. The function runs from
 * a copy outside the repository so it cannot borrow the repo's node_modules.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const built = fileURLToPath(
  new URL("../.vercel/output/functions/__server.func", import.meta.url),
);
if (!existsSync(join(built, "index.mjs"))) {
  console.error("No Vercel build found. Run `npm run build` first.");
  process.exit(1);
}

// Unhandled rejections end the process with a non-zero status, as on Vercel.
const probe = `
const { default: handler } = await import("./index.mjs");
const response = await handler.fetch(
  new Request("https://dawam.example/", { headers: { host: "dawam.example" } }), {},
);
const html = await response.text();
await new Promise((resolve) => setTimeout(resolve, 2000));
const again = await handler.fetch(
  new Request("https://dawam.example/", { headers: { host: "dawam.example" } }), {},
);
if (response.status !== 200 || again.status !== 200 || !html.includes("<title>Dawam</title>")) {
  throw new Error("Unexpected page: " + response.status + "/" + again.status);
}
process.exit(0);
`;

const work = mkdtempSync(join(tmpdir(), "dawam-boot-"));
let failed = false;
try {
  cpSync(built, work, { recursive: true, dereference: true });
  writeFileSync(join(work, "probe.mjs"), probe);
  for (const [name, extra] of [
    ["no database", {}],
    ["no database, sign-in off", { VITE_AUTH_ENABLED: "false" }],
  ]) {
    const run = spawnSync(process.execPath, ["probe.mjs"], {
      cwd: work,
      encoding: "utf8",
      timeout: 30_000,
      env: { PATH: process.env.PATH, HOME: work, NODE_ENV: "production", VERCEL: "1", ...extra },
    });
    if (run.status === 0) {
      console.log(`ok - ${name}: the page loads and the server stays up`);
    } else {
      failed = true;
      console.error(`FAILED - ${name}:\n${run.stderr || run.error}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
