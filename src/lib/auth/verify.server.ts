import { tryGetRequestContext } from "./request-context.server.ts";
import { gateIdentityEnabled } from "./gate-identity.server";
import {
  assertAllowedAuthRequest,
  requireCanonicalAuthRequest,
} from "./request-host.server";
import { auth, authConfigured } from "./server";

/**
 * Server-side session resolution (server-only).
 *
 * Because this app runs its OWN Better Auth at same-origin `/api/auth/*`, the
 * session cookie is sent with every request to this app — server functions AND
 * SSR loaders included. So we resolve the user straight from the request cookies
 * via `auth.api.getSession` (no client-minted JWT needed). Never trust a
 * client-supplied user id — only the result of this verification.
 */

/** True when a real database is configured server-side. */
const databaseConfigured = Boolean(process.env.DATABASE_URL?.trim());

/** Re-export so callers can branch on it without importing `server.ts`. */
export { authConfigured };

if (databaseConfigured && !authConfigured) {
  console.error(
    "[auth] DATABASE_URL is set but auth is disabled (VITE_AUTH_ENABLED=false) " +
      "— requireUserId() will reject every request (fail closed) rather than " +
      "share one dev user on a real database.",
  );
}

/** Dev fallback user id, used only when auth is disabled (VITE_AUTH_ENABLED=false). */
export const DEV_USER_ID = "dev-user";

/**
 * Thrown by `requireUserId` when the caller has no valid session. Carries
 * `status: 401`; `authMiddleware` converts it to a thrown HTTP 401 Response so
 * the server-function transport preserves the status and rejects the client call.
 */
export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

export type VerifiedUser = { id: string; email: string | null };

/**
 * Resolve the signed-in user from the current request, or `null` when auth isn't
 * configured / nobody is signed in. Safe to call from server functions and SSR
 * loaders.
 *
 * `bearerToken` is for the LIVE PREVIEW: the app runs in a partitioned iframe
 * whose cookies don't reach the server, so `authMiddleware` forwards the session
 * as a bearer token, which we present as `Authorization: Bearer …` (the `bearer`
 * plugin resolves it). When deployed no token is passed and the cookie is used.
 */
export async function getSessionUser(
  bearerToken?: string,
): Promise<VerifiedUser | null> {
  const request = tryGetRequestContext();
  if (!request) return null;
  // Server functions do not pass through /api/auth. Apply the same origin
  // policy before reading either a cookie or a caller-supplied bearer token.
  const canonical = requireCanonicalAuthRequest(request);
  if (!authConfigured && !gateIdentityEnabled()) return null;
  if (bearerToken) {
    canonical.headers.set("Authorization", `Bearer ${bearerToken}`);
  }
  // Supplying the Request lets Better Auth use the validated public URL when
  // raw proxy Host syntax is not accepted by its own header validator. Keep
  // the direct API's data return rather than switching it to Response mode.
  const sessionInput = {
    headers: canonical.headers,
    request: canonical,
    asResponse: false as const,
  };
  const session = await auth.api.getSession(sessionInput);
  if (!session?.user) return null;
  return { id: session.user.id, email: session.user.email ?? null };
}

/**
 * Resolve the current user id for a server function, or throw when unauthorized.
 * Prefer `authMiddleware` (`./middleware`), which calls this for you.
 * - Auth enabled -> the verified session user id; throws
 *   `UnauthorizedError` when signed out. Works in the sandbox preview too (real
 *   sign-in via the baked preview client).
 * - Auth disabled (`VITE_AUTH_ENABLED=false`) + `DATABASE_URL` set -> throw (fail
 *   closed): one shared dev user on a real database would let every visitor
 *   read/write everyone's rows.
 * - Auth disabled + no database -> the shared dev user id only for a validated
 *   request origin; a missing request context fails closed.
 */
export async function requireUserId(bearerToken?: string): Promise<string> {
  const request = tryGetRequestContext();
  // This check must precede the auth-off branch: otherwise a shared preview
  // origin could obtain the development identity without a session lookup.
  if (!request) throw new UnauthorizedError();
  assertAllowedAuthRequest(request);
  if (!authConfigured && !gateIdentityEnabled()) {
    if (databaseConfigured) {
      throw new Error(
        "Auth is disabled (VITE_AUTH_ENABLED=false) but DATABASE_URL is set — " +
          "refusing to fall back to the shared dev user against a real database.",
      );
    }
    return DEV_USER_ID;
  }
  const user = await getSessionUser(bearerToken);
  if (!user) throw new UnauthorizedError();
  return user.id;
}
