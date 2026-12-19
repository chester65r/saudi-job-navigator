import {
  isAuthRequestCandidate,
  matchAuthRequest,
} from "./auth-url";
import { handleAuthPopupRequest } from "./popup.server";
import {
  allowedAuthRequestOrigin,
} from "./request-host.server";
import { AUTH_PATH_PREFIX, authDisabled, authForRequest } from "./server";

function forbidden(): Response {
  return new Response("Forbidden", {
    status: 403,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/**
 * Dispatch root and mounted auth endpoints before the SPA router. The request
 * URL is canonicalized to the validated public origin and prefix so Better
 * Auth generates the same callback URL that the browser actually used.
 * Returns null only for unrelated application paths.
 */
export async function dispatchAuthRequest(request: Request): Promise<Response | null> {
  const candidate = isAuthRequestCandidate(request);
  const match = matchAuthRequest(request, AUTH_PATH_PREFIX);
  if (!match) {
    return candidate
      ? new Response("Not Found", {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8" },
        })
      : null;
  }
  if (!candidate) return null;
  if (match.kind === "invalid") return forbidden();

  const origin = allowedAuthRequestOrigin(request);
  if (!origin) return forbidden();

  // Auth-off mode intentionally omits Better Auth's tables. Do not let a direct
  // request initialize its schema-checking handler and turn a public session
  // probe into a 500. The client already uses its local dev identity in this mode.
  if (authDisabled) {
    const method = request.method.toUpperCase();
    if (
      match.kind === "api" &&
      match.rootPath === "/api/auth/get-session" &&
      (method === "GET" || method === "HEAD")
    ) {
      return new Response(method === "HEAD" ? null : "null", {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }
    return new Response("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const current = new URL(request.url);
  const canonicalURL = `${origin}${match.prefix}${match.rootPath}${current.search}`;
  const canonical = canonicalURL === request.url
    ? request
    : new Request(canonicalURL, request);

  if (match.kind === "popup") return handleAuthPopupRequest(canonical);
  return authForRequest(canonical).handler(canonical);
}
