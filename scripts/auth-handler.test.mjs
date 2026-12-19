import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));

test("auth dispatcher and Better Auth agree on canonical public hosts", async () => {
  const previous = new Map();
  const setEnv = (key, value) => {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  setEnv("VITE_AUTH_ENABLED", "true");
  setEnv("E2B_SANDBOX_ID", "example");
  setEnv(
    "BETTER_AUTH_ALLOWED_HOSTS",
    "jobs.example.com:443,*.example.org,*.grok.mil,preview.grok.genai.mil,*.genai.mil,*.grokgsac.com",
  );
  setEnv("BETTER_AUTH_TRUSTED_ORIGINS", undefined);
  setEnv("AUTH_TRUST_PROXY_HEADERS", "true");
  setEnv("BETTER_AUTH_URL", undefined);
  setEnv("DATABASE_URL", undefined);
  setEnv("BETTER_AUTH_TELEMETRY", "false");
  setEnv("GROK_AUTH_CLIENT_ID", "fake-client-id");
  setEnv("GROK_AUTH_CLIENT_SECRET", "fake-client-secret");

  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    resolve: { alias: { "@": `${root}/src` }, tsconfigPaths: true },
    define: {
      __DAWAM_PUBLIC_AUTH_POLICY__: JSON.stringify({
        allowedHosts: ["jobs.example.com", "*.example.org", "localhost:*", "127.0.0.1:*", "[::1]:*"],
        sandboxHostname: "8080-example.e2b.app",
      }),
    },
    server: { middlewareMode: true },
  });

  try {
    const { dispatchAuthRequest } = await server.ssrLoadModule(
      "/src/lib/auth/handler.server.ts",
    );
    const probe = async (host, url = `https://${host}/api/auth/get-session`, headers = {}) => {
      const response = await dispatchAuthRequest(new Request(url, {
        headers: { host, ...headers },
      }));
      assert.ok(response, host);
      return response;
    };

    for (const [host, url] of [
      ["jobs.example.com", "https://jobs.example.com/api/auth/get-session"],
      ["JOBS.EXAMPLE.COM", "https://jobs.example.com/api/auth/get-session"],
      ["jobs.example.com:443", "https://jobs.example.com/api/auth/get-session"],
      ["jobs.example.com.", "https://jobs.example.com./api/auth/get-session"],
      ["JOBS.EXAMPLE.COM.:443", "https://jobs.example.com./api/auth/get-session"],
    ]) {
      const response = await probe(host, url);
      const body = await response.text();
      assert.equal(response.status, 200, `${host}: ${body}`);
      assert.equal(body, "null", host);
    }

    const forwardedDot = await probe(
      "jobs.example.com.",
      "https://jobs.example.com./api/auth/get-session",
      {
        "x-forwarded-host": "JOBS.EXAMPLE.COM.:443",
        "x-forwarded-proto": "https",
      },
    );
    assert.equal(forwardedDot.status, 200);
    assert.equal(await forwardedDot.text(), "null");

    const hostile = await probe(
      "evil.example.com",
      "https://evil.example.com/api/auth/get-session",
    );
    assert.equal(hostile.status, 403);

    const mismatched = await probe(
      "localhost:8080",
      "https://jobs.example.com/api/auth/get-session",
      {
        "x-forwarded-host": "jobs.example.com",
        "x-forwarded-proto": "https",
      },
    );
    assert.equal(mismatched.status, 403);

    const sharedOrigin = await probe(
      "jobs.example.com",
      "https://jobs.example.com/api/auth/get-session",
      { origin: "https://preview.grok.mil" },
    );
    assert.equal(sharedOrigin.status, 403);

    const { handleAuthPopupRequest } = await server.ssrLoadModule(
      "/src/lib/auth/popup.server.ts",
    );
    for (const [host, urlHost] of [
      ["jobs.example.com:443", "jobs.example.com"],
      ["jobs.example.com.", "jobs.example.com."],
    ]) {
      const response = await handleAuthPopupRequest(new Request(
        `https://${urlHost}/auth/popup?done=1`,
        { headers: { host } },
      ));
      assert.equal(response.status, 200, host);
      assert.match(await response.text(), /grok-auth-popup/);
    }
    const directPopupHostile = await handleAuthPopupRequest(new Request(
      "https://evil.example.com/auth/popup?done=1",
      { headers: { host: "evil.example.com" } },
    ));
    assert.equal(directPopupHostile.status, 403);

    const { getSessionUser } = await server.ssrLoadModule(
      "/src/lib/auth/verify.server.ts",
    );
    const { createServerEntry } = await import("@tanstack/react-start/server");
    for (const [host, url] of [
      ["jobs.example.com:443", "https://jobs.example.com/__server_fn"],
      ["jobs.example.com.", "https://jobs.example.com./__server_fn"],
    ]) {
      const entry = createServerEntry({
        fetch: async (_request) => {
          try {
            const user = await getSessionUser();
            return new Response(JSON.stringify(user), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          } catch (error) {
            return new Response(error instanceof Error ? error.message : String(error), {
              status: 500,
            });
          }
        },
      });
      const response = await entry.fetch(new Request(url, { headers: { host } }), {});
      const body = await response.text();
      assert.equal(response.status, 200, `${host}: ${body}`);
      assert.equal(JSON.parse(body), null, host);
    }

    const { auth } = await server.ssrLoadModule("/src/lib/auth/server.ts");
    const { generateGenericState } = await import("better-auth");
    const authContext = await auth.$context;
    for (const origin of [
      "https://preview.grok.mil",
      "https://preview.grok.genai.mil",
      "https://preview.grokgsac.com",
    ]) {
      assert.equal(authContext.isTrustedOrigin(origin), false, origin);
    }
    assert.equal(authContext.isTrustedOrigin("https://jobs.example.com"), true);
    assert.equal(authContext.isTrustedOrigin("https://app.example.org"), true);

    for (const mode of ["cookie", "database"]) {
      const emitted = [];
      const verificationWrites = [];
      const context = {
        ...authContext,
        oauthConfig: { ...authContext.oauthConfig, storeStateStrategy: mode },
        internalAdapter: {
          ...authContext.internalAdapter,
          createVerificationValue: async (value) => {
            verificationWrites.push(value);
            return { id: "fake-verification" };
          },
        },
      };
      const endpointContext = {
        context,
        setCookie: (name, value, attributes) => {
          emitted.push({ name, value, attributes });
        },
        setSignedCookie: async (name, value, _secret, attributes) => {
          emitted.push({ name, value, attributes });
          return `${name}=${value}`;
        },
      };
      await generateGenericState(endpointContext, {
        callbackURL: "https://jobs.example.com/",
        codeVerifier: "fake-verifier",
        expiresAt: Date.now() + 60_000,
      });
      const expectedName = mode === "cookie"
        ? "__Host-grok-auth.oauth_state"
        : "__Host-grok-auth.state";
      assert.equal(emitted.length, 1, mode);
      assert.equal(emitted[0].name, expectedName, mode);
      assert.equal(emitted[0].attributes.secure, true, mode);
      assert.equal(emitted[0].attributes.path, "/", mode);
      assert.equal(emitted[0].attributes.sameSite, "lax", mode);
      assert.equal(emitted[0].attributes.domain, undefined, mode);
      if (mode === "database") assert.equal(verificationWrites.length, 1);
      else assert.equal(verificationWrites.length, 0);
    }
  } finally {
    await server.close();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
