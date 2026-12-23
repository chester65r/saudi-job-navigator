import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
// @ts-expect-error JS plugin alongside the TS vite config
import { grokPwaPlugin } from "./scripts/grok-pwa-plugin.mjs";
// @ts-expect-error JS plugin alongside the TS vite config
import { appEnvPlugin } from "./scripts/app-env-plugin.mjs";
import { isMigrationFile } from "./scripts/migration-plan.mjs";
import {
  PREVIEW_HOST_PATTERNS,
  configuredAuthHostPatterns,
  viteAuthHostPattern,
  withTrailingDotHostVariants,
} from "./src/lib/auth/preview-host.ts";
import { createPublicAuthHostPolicy } from "./src/lib/auth/host-policy.ts";

function resolveNitroPreset(): "vercel" | "node-server" {
  const configured = process.env.NITRO_PRESET?.trim();
  if (!configured || configured === "vercel") return "vercel";
  if (configured === "node-server") return configured;
  throw new Error(`Unsupported NITRO_PRESET: ${configured}; use vercel or node-server`);
}

const NITRO_PRESET = resolveNitroPreset();
const configuredAuthURL = process.env.BETTER_AUTH_URL?.trim();
const explicitAuthHost = configuredAuthURL
  ? new URL(configuredAuthURL).hostname
  : null;
// Only public host metadata is inlined. Credentials and request validation stay
// on the server; this lets the browser reject wrong tenants before auth starts.
const PUBLIC_AUTH_POLICY = createPublicAuthHostPolicy({
  sandboxId: process.env.E2B_SANDBOX_ID,
  allowedHosts: process.env.BETTER_AUTH_ALLOWED_HOSTS,
  baseURL: configuredAuthURL,
});
const ALLOWED_PREVIEW_HOSTS = withTrailingDotHostVariants([...new Set([
  ...PREVIEW_HOST_PATTERNS,
  ...configuredAuthHostPatterns().map(viteAuthHostPattern),
  ...(explicitAuthHost ? [explicitAuthHost] : []),
  "localhost",
  "127.0.0.1",
  "[::1]",
])]);

/** The files `src/lib/db.ts` globs — same directory, same non-recursive scope. */
function hasGlobbedMigrations(root: string): boolean {
  try {
    return readdirSync(join(root, "migrations")).some(isMigrationFile);
  } catch {
    return false;
  }
}

/**
 * Finish PGLite bootstrap during dev-server setup (before traffic). Vite awaits
 * async `configureServer` hooks. Production: `src/lib/db` kicks `ensureDbReady`
 * on import.
 *
 * Vite awaiting the hook puts this on time-to-first-render, so an app with no
 * migrations — no schema to apply — skips it entirely rather than paying for a
 * PGLite instance it never queries.
 */
function pgliteBootstrapPlugin(): Plugin {
  return {
    name: "app-builder:pglite-bootstrap",
    apply: "serve",
    async configureServer(server) {
      if (!hasGlobbedMigrations(server.config.root)) return;
      try {
        const mod = (await server.ssrLoadModule("/src/lib/db.ts")) as {
          ensureDbReady?: () => Promise<void>;
        };
        if (typeof mod.ensureDbReady === "function") {
          await mod.ensureDbReady();
        }
      } catch (err) {
        console.error("[app-builder] DB bootstrap failed:", err);
        throw err;
      }
    },
  };
}

/**
 * Dispatch root and path-mounted auth endpoints before TanStack Start / SPA
 * fallback. The production equivalent is server/middleware/auth.ts.
 */
function authDispatchPlugin(): Plugin {
  return {
    name: "app-builder:auth-dispatch",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        try {
          const rawUrl = req.url ?? "";
          const pathOnly = rawUrl.split("?", 1)[0] ?? "";
          const isAuthPath =
            /(?:^|\/)api\/auth(?:\/|$)/.test(pathOnly) ||
            /(?:^|\/)auth\/popup\/?$/.test(pathOnly);
          if (!isAuthPath) {
            next();
            return;
          }

          const forwardedHost = req.headers["x-forwarded-host"];
          const host = String(forwardedHost ?? req.headers.host ?? "");
          const proto = String(
            req.headers["x-forwarded-proto"] ??
              ((req.socket as { encrypted?: boolean } | undefined)?.encrypted ? "https" : "http"),
          );
          if (!host || !rawUrl.startsWith("/")) {
            res.statusCode = 403;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("Forbidden");
            return;
          }
          const requestHeaders = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue;
            if (Array.isArray(value)) {
              for (const v of value) requestHeaders.append(key, v);
            } else {
              requestHeaders.set(key, value);
            }
          }

          const method = (req.method ?? "GET").toUpperCase();
          const init: RequestInit & { duplex?: "half" } = {
            method,
            headers: requestHeaders,
          };
          if (method !== "GET" && method !== "HEAD") {
            init.body = req as unknown as BodyInit;
            init.duplex = "half";
          }
          const request = new Request(`${proto}://${host}${rawUrl}`, init);
          const mod = (await server.ssrLoadModule("/src/lib/auth/handler.server.ts")) as {
            dispatchAuthRequest: (req: Request) => Promise<Response | null>;
          };
          const response = await mod.dispatchAuthRequest(request);
          if (!response) {
            res.statusCode = 404;
            res.end("Not Found");
            return;
          }

          res.statusCode = response.status;
          const setCookies = response.headers.getSetCookie();
          response.headers.forEach((value, key) => {
            if (key.toLowerCase() === "set-cookie") return;
            res.setHeader(key, value);
          });
          for (const cookie of setCookies) res.appendHeader("set-cookie", cookie);
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          console.error("[app-builder] auth handler failed:", err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("auth request failed");
          }
        }
      });
    },
  };
}

// `0.0.0.0:8080` is the live-preview contract — don't change host/port.
// The dev server starts once `src/router.tsx` and `src/routes/` exist — see
// AGENTS.md § "First scaffold".
export default defineConfig(({ command, isPreview }) => ({
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
    allowedHosts: ALLOWED_PREVIEW_HOSTS,
  },
  preview: {
    host: "0.0.0.0",
    port: 8081,
    strictPort: true,
    allowedHosts: ALLOWED_PREVIEW_HOSTS,
  },
  resolve: { tsconfigPaths: true },
  define: {
    __DAWAM_PUBLIC_AUTH_POLICY__: JSON.stringify(PUBLIC_AUTH_POLICY),
  },
  // Nitro's Vite environment bundles dependencies by default. PGlite locates its
  // WASM/data files relative to its own package, so keep that package external
  // in the standalone image (where production dependencies are installed).
  ...(NITRO_PRESET === "node-server"
    ? {
        environments: {
          nitro: {
            build: {
              rollupOptions: { external: ["@electric-sql/pglite"] },
            },
          },
        },
      }
    : {}),
  plugins: [
    pgliteBootstrapPlugin(),
    // Before tanstackStart so auth endpoints never fall through to the SPA.
    authDispatchPlugin(),
    // Dev-only /__app-env, read by scripts/check-auth-invariant.mjs.
    appEnvPlugin(),
    // PWA head + ?install=1 tutorial page; runs before Start/Nitro.
    grokPwaPlugin(),
    tailwindcss(),
    tanstackStart(),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset: NITRO_PRESET,
            // PGlite reads its WASM/data files relative to its own package. Copy
            // the traced package into the Vercel function instead of bundling it,
            // or the sign-in-off demo has no database.
            ...(NITRO_PRESET === "vercel"
              ? { traceDeps: ["@electric-sql/pglite"] }
              : {}),
            // Auto-registers server/middleware/* (the PWA install page +
            // manifest + head-tag middleware). Nitro v3 defaults serverDir to
            // false, so removing this silently unwires /?install=1 on deploys.
            serverDir: "./server",
          }),
        ]
      : []),
    viteReact(),
  ],
}));
