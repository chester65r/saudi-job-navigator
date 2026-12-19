import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path);
  }
  return files;
}

function hasAuthMiddleware(endpoint) {
  let current = endpoint.parent;
  while (current && !ts.isSourceFile(current)) {
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      current.expression.name.text === "middleware"
    ) {
      const argument = current.arguments[0];
      if (
        argument &&
        ts.isArrayLiteralExpression(argument) &&
        argument.elements.some((element) => ts.isIdentifier(element) && element.text === "authMiddleware")
      ) {
        return true;
      }
    }
    current = current.parent;
  }
  return false;
}

test("every concrete server function is authenticated or explicitly public", async () => {
  // Sign-in must be renderable before a session exists. This endpoint returns
  // only provider/setup booleans and public provider labels, never credentials,
  // token state, user data, or connector readiness.
  const intentionallyPublic = new Set(["src/lib/auth/status.ts"]);
  const files = await sourceFiles(join(root, "src"));
  const endpoints = [];
  const unprotected = [];

  for (const file of files) {
    const text = await readFile(file, "utf8");
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "createServerFn") {
        const location = source.getLineAndCharacterOfPosition(node.getStart(source));
        const id = `${relative(root, file)}:${location.line + 1}`;
        endpoints.push(id);
        if (!hasAuthMiddleware(node) && !intentionallyPublic.has(relative(root, file))) {
          unprotected.push(id);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  assert.ok(endpoints.length >= 12, "the invariant must discover the real endpoint set");
  assert.ok(endpoints.some((id) => id.startsWith("src/lib/app-data/readiness.ts:")));
  assert.deepEqual(unprotected, [], `server functions missing authMiddleware: ${unprotected.join(", ")}`);
});
