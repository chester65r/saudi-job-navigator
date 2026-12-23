/**
 * Self-hosted Better Auth for THIS app (server-only).
 *
 * Pre-wired for live preview + deploy — do not rewrite this file. To enable
 * local email/password, flip the flag in `./email-password` only (see auth skill).
 *
 * The app runs its own Better Auth at `/api/auth/*`, so the session cookie stays
 * on this app's own origin. Sign-in federates to the shared **Grok auth broker**
 * (`GROK_AUTH_ISSUER`) via the `genericOAuth` plugin — the broker brokers the
 * upstream sign-in methods (Google, X, …) and holds their shared secrets; this
 * app only holds its own client id/secret and names the upstream it wants via
 * each provider's `idp` hint.
 *
 * Tri-mode:
 *   - Deployed: the deployer injects a per-app `GROK_AUTH_*` + `BETTER_AUTH_URL`
 *     + `DATABASE_URL`, so real federated auth is persisted in Postgres.
 *   - Sandbox live preview: an explicitly configured preview client (`./preview`)
 *     and an exact validated public host are required for real sign-in (no demo
 *     users). Shared path-based origins never receive auth. Sessions and
 *     identities persist in the embedded PGLite DB (same DB as app data); the
 *     process restart wipes both. Eligible iframe clients use a bearer token
 *     (partitioned cookies) — see `client.ts`.
 *   - Off (`VITE_AUTH_ENABLED=false`, the shipped default): no providers;
 *     `requireUserId` resolves a dev user only for a validated request origin
 *     with no database configured, and throws fail-closed otherwise (see
 *     `verify.server.ts`).
 *
 * NEVER import this from client code — it pulls in `pg` + the preview secret +
 * server-only Better Auth internals. The client uses `@/lib/auth/client`;
 * components read the user via `@/lib/auth/use-current-user`; server functions get
 * a verified id via `@/lib/auth/middleware`.
 */
import { betterAuth } from "better-auth";
import { bearer, genericOAuth } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { getCookie } from "@tanstack/react-start/server";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { ensureDbReady, getPglite } from "../db";
import { emailAndPasswordEnabled } from "./email-password";
import { GATE_PROVIDER_ID, gateIdentitySessions } from "./gate-session.server";
import { GROK_PROVIDERS } from "./providers";
import { pgliteDialect } from "./pglite-dialect";
import {
  appPrefixFromAuthBaseURL,
  authBasePath,
  normalizeAppPrefix,
  normalizeAuthBaseURL,
  requestAuthBaseURL,
} from "./auth-url";
import { shouldTrustAuthProxyHeaders } from "./request-host.server";
import {
  GROK_ISSUER_DEFAULT,
  PREVIEW_ALLOWED_HOSTS,
  PREVIEW_CLIENT_ID,
  PREVIEW_CLIENT_SECRET,
} from "./preview";
import {
  isSharedPathPreviewHostname,
  withBetterAuthHostVariants,
} from "./preview-host";

// Kick (and share) PGLite bootstrap as soon as the auth server module loads.
// A failure is logged by ../db and thrown again by the first query. Left
// unhandled here, it would stop the whole server, sign-in notice included.
ensureDbReady().catch(() => undefined);

/**
 * Preview secret must outlive module reloads: PGLite (and its session rows) is
 * stored on `globalThis`, so an HMR re-eval of this file must NOT mint a new
 * signing secret or every existing session becomes invalid mid-dev. Process
 * restart clears both the secret and PGLite together.
 */
const globalAuthRef = globalThis as typeof globalThis & {
  __grokAuthPreviewSecret__?: string;
};
function previewAuthSecret(): string {
  globalAuthRef.__grokAuthPreviewSecret__ ??= randomBytes(32).toString("hex");
  return globalAuthRef.__grokAuthPreviewSecret__;
}

/** Read an env var, treating empty/whitespace as unset. */
const env = (key: string): string | undefined => {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
};

// Explicit off-switch. The deployer sets `VITE_AUTH_ENABLED=true` when it
// provisions auth; set it to "false" to force auth off everywhere (dev user).
export const authDisabled = env("VITE_AUTH_ENABLED") === "false";

// Broker federation creds: the deployer injects a per-app client when deployed;
// otherwise it may fall back to the explicitly configured preview client. The
// request guard still requires an exact eligible callback host (see `./preview`).
const grokIssuer = env("GROK_AUTH_ISSUER") ?? GROK_ISSUER_DEFAULT;
const grokClientId = env("GROK_AUTH_CLIENT_ID") ?? PREVIEW_CLIENT_ID;
const grokClientSecret = env("GROK_AUTH_CLIENT_SECRET") ?? PREVIEW_CLIENT_SECRET;
const googleClientId = env("GOOGLE_CLIENT_ID");
const googleClientSecret = env("GOOGLE_CLIENT_SECRET");
export const grokOAuthEnabled =
  !authDisabled && Boolean(grokClientId && grokClientSecret);
export const standaloneGoogleEnabled =
  !authDisabled && !grokOAuthEnabled && Boolean(googleClientId && googleClientSecret);

/** True when federated sign-in is active (real auth is enforced). */
export const authConfigured = grokOAuthEnabled || standaloneGoogleEnabled;

// This app's own Better Auth origin. When deployed the deployer injects the
// public URL. In an E2B sandbox the exact public host is derived from
// E2B_SANDBOX_ID; no wildcard preview host is trusted by default. Shared
// path-based preview origins are rejected before this handler is reached.
const configuredBaseURL = env("BETTER_AUTH_URL");
const explicitBaseURL = configuredBaseURL
  ? normalizeAuthBaseURL(configuredBaseURL)
  : undefined;
if (explicitBaseURL && isSharedPathPreviewHostname(new URL(explicitBaseURL).hostname)) {
  throw new Error("BETTER_AUTH_URL cannot use a shared path-preview origin");
}
const configuredPrefix = env("BETTER_AUTH_BASE_PATH");
export const AUTH_PATH_PREFIX = explicitBaseURL
  ? appPrefixFromAuthBaseURL(explicitBaseURL)
  : configuredPrefix
    ? normalizeAppPrefix(configuredPrefix)
    : "";
if (explicitBaseURL && configuredPrefix && AUTH_PATH_PREFIX !== normalizeAppPrefix(configuredPrefix)) {
  throw new Error("BETTER_AUTH_BASE_PATH conflicts with the path in BETTER_AUTH_URL");
}
const explicitBasePath = explicitBaseURL ? authBasePath(explicitBaseURL) : "/api/auth";
// Explicit `string[]` (not a readonly tuple) — Better Auth's DynamicBaseURLConfig
// requires a mutable `allowedHosts: string[]`.
const previewAllowedHosts: string[] = [...PREVIEW_ALLOWED_HOSTS];
// Local `npm run dev` (port 8080 contract). Browsers may send Origin as any of
// these for the same server — trusting only `localhost` rejects `127.0.0.1` and
// breaks email/password with "Invalid origin".
const LOCAL_DEV_HOSTS = ["localhost:*", "127.0.0.1:*", "[::1]:*"];
const LOCAL_DEV_ORIGINS: string[] = [
  "http://localhost:8080",
  "http://localhost.:8080",
  "http://127.0.0.1:8080",
  "http://[::1]:8080",
];
const baseURL = explicitBaseURL ?? {
  // Include loopback hosts so dynamic baseURL resolves for local email/password
  // alongside the exact configured preview host.
  allowedHosts: withBetterAuthHostVariants([
    ...previewAllowedHosts,
    ...LOCAL_DEV_HOSTS,
  ]),
  // `auto` supports HTTPS previews and HTTP loopback development. There is
  // deliberately no fallback: an unlisted Host must fail, not mint localhost
  // OAuth callbacks that look successful.
  protocol: "auto" as const,
};

// Origins Better Auth accepts on credentialed POSTs (sign-up/sign-in, etc.).
// Missing entries here surface as FORBIDDEN "Invalid origin".
const trustedOrigins: string[] = explicitBaseURL
  ? [new URL(explicitBaseURL).origin, ...LOCAL_DEV_ORIGINS]
  : [
      // Exact hosts (matched against Origin's host); any additional wildcard
      // must be explicitly configured by the deployer.
      ...previewAllowedHosts,
      // Full-origin forms matched against Origin.
      ...previewAllowedHosts.flatMap((host) => [`https://${host}`, `http://${host}`]),
      ...LOCAL_DEV_ORIGINS,
    ];

const databaseUrl = env("DATABASE_URL");

// Static broker OAuth endpoints (skip OIDC discovery on every sign-in / callback).
// Discovery would cost an extra network hop to the broker before the popup can
// even redirect to Google/X — the live-preview popup felt stuck on the app for
// that whole round-trip. These paths match the broker's discovery document.
const issuerBase = grokIssuer.replace(/\/+$/, "");
const grokAuthorizationUrl = `${issuerBase}/api/auth/oauth2/authorize`;
const grokTokenUrl = `${issuerBase}/api/auth/oauth2/token`;
const grokUserInfoUrl = `${issuerBase}/api/auth/oauth2/userinfo`;

// Real Postgres when `DATABASE_URL` is set (deployed apps), else the app's
// embedded PGLite (preview) via a Kysely dialect — so Better Auth persists to the
// SAME DB as app data, including email/password users. Both use the Better Auth
// schema from `migrations/auth/0001_auth.sql`, copied into `migrations/` when
// the app turns sign-in on.
const database = databaseUrl
  ? new Pool({ connectionString: databaseUrl })
  : { dialect: pgliteDialect(() => getPglite()), type: "postgres" as const };

/** Session token cookie name — also read by the live-preview popup completion page. */
export const SESSION_TOKEN_COOKIE = "__Host-grok-auth.session_token";

// Built separately so the `betterAuth({...})` call stays easy to edit without
// breaking brackets (models often trip on the conditional plugin spread).
const grokOAuthPlugin = grokOAuthEnabled
  ? genericOAuth({
      config: GROK_PROVIDERS.map(({ providerId, idp }) => ({
        providerId,
        clientId: grokClientId as string,
        clientSecret: grokClientSecret as string,
        // Prefer static endpoints over `discoveryUrl` so initiating (and
        // completing) OAuth does not wait on a broker discovery fetch.
        authorizationUrl: grokAuthorizationUrl,
        tokenUrl: grokTokenUrl,
        userInfoUrl: grokUserInfoUrl,
        scopes: ["openid", "profile", "email"],
        // `prompt: "login"` forces the broker to re-authenticate against the
        // upstream on every sign-in instead of silently reusing an existing
        // broker session. Combined with the broker sending Google
        // `prompt=select_account`, the user always gets the account chooser
        // and can pick (or switch) which account to sign in with.
        authorizationUrlParams: { idp, prompt: "login" },
      })),
    })
  : null;

function buildAuth(override?: { baseURL: string; basePath: string }) {
  return betterAuth({
  baseURL: override?.baseURL ?? baseURL,
  basePath: override?.basePath ?? explicitBasePath,
  // Deployed apps inject BETTER_AUTH_SECRET. Preview: process-stable secret on
  // globalThis so HMR doesn't invalidate PGLite-backed sessions (see above).
  secret: env("BETTER_AUTH_SECRET") ?? previewAuthSecret(),
  database,

  // CSRF / origin check for credentialed auth POSTs (email sign-up/sign-in, …).
  // See `trustedOrigins` construction above — must cover live preview hosts AND
  // local loopback variants, or clients get "Invalid origin".
  trustedOrigins,

  // Encrypt broker-issued OAuth tokens at rest. Never implicitly merge accounts
  // because two providers report the same email: only an authenticated explicit
  // linking flow may establish that relationship.
  account: {
    encryptOAuthTokens: true,
    accountLinking: {
      enabled: true,
      disableImplicitLinking: true,
      requireLocalEmailVerified: true,
      trustedProviders: [
        ...GROK_PROVIDERS.map((p) => p.providerId),
        GATE_PROVIDER_ID,
        ...(standaloneGoogleEnabled ? ["google"] : []),
      ],
    },
  },

  // Cache the session in the short-lived signed `session_data` cookie so reads
  // (incl. the client's `/get-session`) skip the DB — this shrinks the "loading"
  // window and reduces auth flicker. See the `auth` skill for the full
  // flicker-prevention guidance (gate on `isPending`; SSR the session).
  session: { cookieCache: { enabled: true, maxAge: 300 } },

  // Local email/password — toggled only via `./email-password` (not a plugin).
  ...(emailAndPasswordEnabled ? { emailAndPassword: { enabled: true } } : {}),

  // Standalone Google OAuth for non-Grok deployments (Cloud Run, Vercel, etc.).
  ...(standaloneGoogleEnabled
    ? {
        socialProviders: {
          google: {
            clientId: googleClientId as string,
            clientSecret: googleClientSecret as string,
          },
        },
      }
    : {}),

  // `__Host-` prefixed cookies: the browser REFUSES any same-named cookie that
  // carries a `Domain` attribute, so a sibling `*.grok.me` app cannot "toss" a
  // `Domain=.grok.me` session cookie onto this app. `__Host-` requires Secure +
  // Path=/ + no Domain; Better Auth otherwise uses `__Secure-` (which permits
  // Domain), so we drop its auto prefix (`useSecureCookies: false`) and set
  // Secure + the names ourselves. (Browsers allow Secure cookies on
  // `http://localhost`, so local dev still works.)
  advanced: {
    // Preview platforms terminate TLS and forward the public host/protocol.
    // Dynamic baseURL still validates the resulting host against allowedHosts.
    trustedProxyHeaders: shouldTrustAuthProxyHeaders(),
    useSecureCookies: false,
    defaultCookieAttributes: { secure: true, sameSite: "lax", path: "/" },
    cookies: {
      session_token: { name: SESSION_TOKEN_COOKIE },
      session_data: { name: "__Host-grok-auth.session_data" },
      account_data: { name: "__Host-grok-auth.account_data" },
      dont_remember: { name: "__Host-grok-auth.dont_remember" },
      // Better Auth uses `state` for database-backed OAuth state and
      // `oauth_state` for cookie-backed state. Harden both storage modes.
      state: { name: "__Host-grok-auth.state" },
      oauth_state: { name: "__Host-grok-auth.oauth_state" },
    },
  },

  plugins: [
    gateIdentitySessions(),

    // One genericOAuth provider per upstream (when auth is on), all federating
    // to the broker with the SAME client and differing only by the `idp` hint.
    ...(grokOAuthPlugin ? [grokOAuthPlugin] : []),

    // Accept `Authorization: Bearer <session-token>` as an alternative to the
    // cookie. Needed for the LIVE PREVIEW: the app runs in an embedded iframe
    // where cookies are partitioned, so after popup sign-in it authenticates with
    // a bearer token instead (see `client.ts` / the `auth` skill). The hook only
    // fires when an Authorization header is present, so the cookie path
    // (deployed apps) is unaffected.
    bearer(),

    // Bridges Better Auth's Set-Cookie into TanStack Start responses. MUST be
    // last so it runs after every other plugin's hooks.
    tanstackStartCookies(),
  ],
  });
}

type AuthInstance = ReturnType<typeof buildAuth>;
export const auth = buildAuth();

// Only prefixed dynamic previews need separate Better Auth contexts. Keep the
// cache bounded because prefixes are request-derived on path-based preview hosts.
const prefixedAuthInstances = new Map<string, AuthInstance>();
const MAX_PREFIXED_AUTH_INSTANCES = 16;

/** Resolve the auth context whose callback URL matches this canonical request. */
export function authForRequest(request: Request): AuthInstance {
  if (explicitBaseURL) return auth;
  const requestBaseURL = requestAuthBaseURL(request, AUTH_PATH_PREFIX);
  if (!requestBaseURL) return auth;
  const existing = prefixedAuthInstances.get(requestBaseURL);
  if (existing) return existing;
  const created = buildAuth({ baseURL: requestBaseURL, basePath: authBasePath(requestBaseURL) });
  if (prefixedAuthInstances.size >= MAX_PREFIXED_AUTH_INSTANCES) {
    const oldest = prefixedAuthInstances.keys().next().value;
    if (oldest) prefixedAuthInstances.delete(oldest);
  }
  prefixedAuthInstances.set(requestBaseURL, created);
  return created;
}

export function readSessionToken(): string | null {
  return getCookie(SESSION_TOKEN_COOKIE) ?? null;
}

// Re-exported for convenience; the array lives in the dependency-free
// `providers.ts` so the client can import it too.
export { GROK_PROVIDERS } from "./providers";
