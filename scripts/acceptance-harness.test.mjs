import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("Firestore acceptance source keeps all seven scenarios on the explicit named database", () => {
  const harness = source("firestore.test.cjs");
  assert.equal((harness.match(/^test\(/gm) || []).length, 7);
  assert.match(harness, /getFirestore\(app, DATABASE_ID\)/);
  assert.match(harness, /databases\/\$\{encodeURIComponent\(DATABASE_ID\)\}\/documents/);
  assert.match(harness, /androidDatabase !== DATABASE_ID/);
  assert.doesNotMatch(
    harness,
    /testEnv\.(?:authenticatedContext|unauthenticatedContext)|\.firestore\(\)/,
  );
});

test("shared Android text is consumed once and cleared during account changes", () => {
  const activity = source("app/src/main/java/com/example/MainActivity.kt");
  assert.match(activity, /intent\.action = null/);
  assert.match(activity, /intent\.removeExtra\(Intent\.EXTRA_SUBJECT\)/);
  assert.match(activity, /intent\.removeExtra\(Intent\.EXTRA_TEXT\)/);
  assert.match(activity, /if \(previous != user\?\.uid\)[\s\S]{0,500}?onConsumeSharedText\(\)/);
});

test("temporary Vite wrappers are detached and clean up their whole process group", () => {
  for (const [path, pid] of [
    ["scripts/check-auth-with-dev-server.mjs", "server.pid"],
    ["scripts/e2e-dawam.mjs", "child.pid"],
  ]) {
    const script = source(path);
    assert.match(script, /detached: process\.platform !== "win32"/, path);
    assert.ok(script.includes(`process.kill(-${pid}, signal)`), path);
    assert.match(script, /signalServer\([^\n]*"SIGKILL"\)/, path);
  }
});
