import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const scripts = ["build-android-preview.sh", "test-firestore-with-jdk25.sh"];
const skip =
  process.platform === "linux" && process.arch === "x64" ? false : "requires Linux x86_64";

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), "dawam-builder-security-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function cleanEnvironment() {
  const env = { ...process.env };
  for (const name of ["ANDROID_HOME", "VERCEL_ENV", "VERCEL_TARGET", "XDG_CACHE_HOME"]) {
    delete env[name];
  }
  return env;
}

function runBuilder(script, env) {
  return spawnSync("bash", [join(root, "scripts", script)], {
    cwd: root,
    env: { ...cleanEnvironment(), ...env },
    encoding: "utf8",
    timeout: 10_000,
  });
}

test("both builders default to a guarded per-user cache", () => {
  for (const script of scripts) {
    const source = readFileSync(join(root, "scripts", script), "utf8");
    assert.ok(
      source.includes(
        "WORK=${ANDROID_BUILD_WORK_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/dawam-android-builder}",
      ),
      `${script} must default to the per-user cache`,
    );
    assert.ok(source.includes('[[ -L "$WORK" || ! -d "$WORK"'), script);
    assert.ok(source.includes("stat -c '%u' \"$WORK\""), script);
    assert.ok(source.includes('chmod 700 "$WORK"'), script);
    assert.ok(!source.includes("WORK=${ANDROID_BUILD_WORK_DIR:-/tmp/"), script);
  }
});

test("both builders refuse a symlinked work directory before reading tools", { skip }, (t) => {
  for (const script of scripts) {
    const directory = temporaryDirectory(t);
    const actual = join(directory, "actual");
    const link = join(directory, "link");
    mkdirSync(actual);
    symlinkSync(actual, link, "dir");
    const result = runBuilder(script, {
      ANDROID_BUILD_WORK_DIR: link,
      RUN_FIRESTORE_TESTS: "false",
    });
    assert.equal(result.status, 1, `${script}: ${result.stderr}`);
    assert.match(result.stderr, /Refusing work directory/);
    assert.deepEqual(readdirSync(actual), [], `${script} accessed the symlink target`);
  }
});

test("the Firestore runner creates its default cache as mode 0700", { skip }, (t) => {
  const directory = temporaryDirectory(t);
  const home = join(directory, "home");
  const bin = join(directory, "bin");
  const curlLog = join(directory, "curl-args");
  mkdirSync(home);
  mkdirSync(bin);
  const curl = join(bin, "curl");
  writeFileSync(curl, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$CURL_LOG"\nexit 99\n');
  chmodSync(curl, 0o755);

  const result = runBuilder("test-firestore-with-jdk25.sh", {
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    CURL_LOG: curlLog,
  });
  assert.equal(result.status, 99, result.stderr);
  const work = join(home, ".cache", "dawam-android-builder");
  assert.equal(statSync(work).mode & 0o777, 0o700);
  assert.ok(
    readFileSync(curlLog, "utf8").includes(join(work, "temurin25.tar.gz")),
    "the download must stay inside the per-user cache",
  );
});

test(
  "an external ANDROID_HOME cannot execute SDK tools outside the guarded cache",
  { skip },
  (t) => {
    const directory = temporaryDirectory(t);
    const home = join(directory, "home");
    const externalSdk = join(directory, "external-sdk");
    const bin = join(directory, "bin");
    const work = join(home, ".cache", "dawam-android-builder");
    const jdkBin = join(work, "jdk-17", "bin");
    const gradleBin = join(work, "gradle-9.3.1", "bin");
    const externalBin = join(externalSdk, "cmdline-tools", "latest", "bin");
    for (const path of [home, bin, jdkBin, gradleBin, externalBin]) {
      mkdirSync(path, { recursive: true });
    }
    const executable = (path, content) => {
      writeFileSync(path, content);
      chmodSync(path, 0o755);
    };
    for (const tool of ["java", "javac"]) {
      executable(join(jdkBin, tool), "#!/bin/sh\nexit 0\n");
    }
    executable(join(gradleBin, "gradle"), "#!/bin/sh\nexit 0\n");
    const marker = join(directory, "external-sdk-executed");
    const curlLog = join(directory, "curl-args");
    executable(
      join(externalBin, "sdkmanager"),
      '#!/bin/sh\nprintf executed > "$EXTERNAL_MARKER"\nexit 0\n',
    );
    executable(join(bin, "curl"), '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$CURL_LOG"\nexit 99\n');

    const result = runBuilder("build-android-preview.sh", {
      HOME: home,
      ANDROID_HOME: externalSdk,
      PATH: `${bin}:${process.env.PATH}`,
      CURL_LOG: curlLog,
      EXTERNAL_MARKER: marker,
      RUN_FIRESTORE_TESTS: "false",
    });
    assert.equal(existsSync(marker), false, "the external sdkmanager was executed");
    assert.equal(result.status, 99, result.stderr || result.stdout);
    assert.match(readFileSync(curlLog, "utf8"), /commandlinetools-linux\.zip/);
  },
);
