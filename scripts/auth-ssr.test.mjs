import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));

test("auth SSR is pending and never exposes the development identity", async () => {
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    resolve: { alias: { "@": `${root}/src` }, tsconfigPaths: true },
    define: {
      __DAWAM_PUBLIC_AUTH_POLICY__: JSON.stringify({
        allowedHosts: [
          "8080-example.e2b.app",
          "localhost:*",
          "127.0.0.1:*",
          "[::1]:*",
        ],
        sandboxHostname: "8080-example.e2b.app",
      }),
    },
    server: { middlewareMode: true },
  });

  try {
    const [{ AuthProvider }, { useCurrentUserState }] = await Promise.all([
      server.ssrLoadModule("/src/lib/auth/provider.tsx"),
      server.ssrLoadModule("/src/lib/auth/use-current-user.ts"),
    ]);
    function Probe() {
      const state = useCurrentUserState();
      return React.createElement("pre", null, JSON.stringify(state));
    }
    const html = renderToString(
      React.createElement(AuthProvider, null, React.createElement(Probe)),
    );
    assert.match(html, /user&quot;:null/);
    assert.match(html, /isPending&quot;:true/);
    assert.doesNotMatch(html, /dev-user|Dev User/);
  } finally {
    await server.close();
  }
});
