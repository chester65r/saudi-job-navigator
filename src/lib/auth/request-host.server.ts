import {
  createPublicAuthHostPolicy,
  isAllowedSandboxHostname,
  isLoopbackAuthHostname,
  matchesAuthHostPattern,
  normalizeAuthHost,
} from "./host-policy.ts";
import {
  isSharedPathPreviewHostname,
  sandboxPreviewHostname,
} from "./preview-host.ts";

function defaultAllowedHosts(sandboxId = process.env.E2B_SANDBOX_ID): string[] {
  return createPublicAuthHostPolicy({
    sandboxId,
    allowedHosts: process.env.BETTER_AUTH_ALLOWED_HOSTS,
    baseURL: process.env.BETTER_AUTH_URL,
  }).allowedHosts;
}

/** Forwarded headers are opt-in so direct clients cannot spoof a public host. */
export function shouldTrustAuthProxyHeaders(): boolean {
  return process.env.AUTH_TRUST_PROXY_HEADERS?.trim().toLowerCase() === "true";
}

export class AuthRequestOriginError extends Error {
  readonly status = 403;
  constructor() {
    super("Forbidden: auth origin is not allowed");
    this.name = "AuthRequestOriginError";
  }
}

function parseHttpHost(host: string | undefined, protocol: string): URL | null {
  if (
    !host ||
    host.length > 255 ||
    /[\s\\/@,?#]/.test(host) ||
    (protocol !== "http" && protocol !== "https")
  ) {
    return null;
  }
  // Validate the raw authority before URL parsing can normalize away
  // percent-encoding or legacy numeric-IP spellings.
  if (!normalizeAuthHost(host, protocol)) return null;
  try {
    const parsed = new URL(`${protocol}://${host}`);
    if (parsed.username || parsed.password || parsed.pathname !== "/") return null;
    return parsed;
  } catch {
    return null;
  }
}

function comparableHost(url: URL): string {
  return normalizeAuthHost(url.host, url.protocol) ?? "";
}

/**
 * Return the validated public origin, or null when the request must be rejected.
 * The optional sandboxId is injectable for tests; production reads the server
 * metadata at call time. Shared path hosts and non-exact E2B hosts are denied
 * independently of the supplied allowlist.
 */
export function allowedAuthRequestOrigin(
  request: Request,
  allowedHosts?: string[],
  trustProxyHeaders = shouldTrustAuthProxyHeaders(),
  sandboxId = process.env.E2B_SANDBOX_ID,
): string | null {
  const requestURL = new URL(request.url);
  const requestProtocol = requestURL.protocol.slice(0, -1);
  if (!normalizeAuthHost(requestURL.host, requestProtocol)) return null;

  // Better Auth validates Origin independently of Host. Do not let a wildcard
  // trusted origin (or another configuration source) re-admit a shared preview
  // origin after the destination Host has passed this guard.
  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    let origin: URL;
    try {
      origin = new URL(originHeader);
    } catch {
      return null;
    }
    const originProtocol = origin.protocol.slice(0, -1);
    if (
      (originProtocol !== "http" && originProtocol !== "https") ||
      origin.username || origin.password || origin.pathname !== "/" ||
      origin.search || origin.hash ||
      !normalizeAuthHost(origin.host, originProtocol) ||
      isSharedPathPreviewHostname(origin.hostname)
    ) {
      return null;
    }
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.trim();
  const hasForwardedHost = request.headers.has("x-forwarded-host");
  const hasForwardedProto = request.headers.has("x-forwarded-proto");

  // Proxy headers must be explicitly trusted, complete, and unambiguous.
  // Better Auth also requires both values before using them for callbacks.
  if ((hasForwardedHost || hasForwardedProto) && !trustProxyHeaders) return null;
  if (hasForwardedHost !== hasForwardedProto) return null;
  if (hasForwardedHost && (!forwardedHost || !forwardedProto)) return null;

  const host = (trustProxyHeaders && forwardedHost) || request.headers.get("host")?.trim() || requestURL.host;
  const protocol = (trustProxyHeaders && forwardedProto) || requestProtocol;
  const parsed = parseHttpHost(host, protocol);
  if (!parsed) return null;

  if (hasForwardedHost) {
    // Trusting a proxy must not let a direct client pair an arbitrary connection
    // Host with a different public callback host. Preserve the public Host at
    // the proxy; default ports are normalized by URL (https:443 == no port).
    const connectionHost = request.headers.get("host")?.trim() || requestURL.host;
    const connection = parseHttpHost(connectionHost, protocol);
    if (!connection || comparableHost(connection) !== comparableHost(parsed)) return null;
  }

  const hostname = parsed.hostname;
  // Check both the effective public host and the URL supplied by the server.
  // This prevents a proxy/internal URL from laundering a shared origin through
  // a loopback Host header (or vice versa).
  if (
    isSharedPathPreviewHostname(hostname) ||
    isSharedPathPreviewHostname(requestURL.hostname)
  ) {
    return null;
  }
  const expectedSandboxHostname = sandboxPreviewHostname(sandboxId);
  if (
    !isAllowedSandboxHostname(hostname, expectedSandboxHostname) ||
    !isAllowedSandboxHostname(requestURL.hostname, expectedSandboxHostname)
  ) {
    return null;
  }

  const normalizedHost = comparableHost(parsed);
  const hosts = allowedHosts ?? defaultAllowedHosts(sandboxId);
  if (!normalizedHost || !hosts.some((pattern) =>
    matchesAuthHostPattern(normalizedHost, pattern, protocol)
  )) return null;
  if (protocol === "http" && !isLoopbackAuthHostname(hostname)) return null;
  return parsed.origin;
}

/**
 * Rebuild an auth request after validating its public origin. Better Auth also
 * reads Host/x-forwarded-* directly, so validating only the outer URL is not
 * enough: default ports and trailing dots must have the same meaning in both
 * layers. The caller supplies an already matched root path (including any
 * mounted prefix); query, body, cookies, and authorization headers are retained.
 */
export type CanonicalAuthRequestOptions = {
  allowedHosts?: string[];
  trustProxyHeaders?: boolean;
  sandboxId?: string;
};

export function canonicalizeAuthRequest(
  request: Request,
  pathname = new URL(request.url).pathname,
  options: CanonicalAuthRequestOptions = {},
): Request | null {
  const origin = allowedAuthRequestOrigin(
    request,
    options.allowedHosts,
    options.trustProxyHeaders,
    options.sandboxId,
  );
  if (!origin || !pathname.startsWith("/") || pathname.startsWith("//")) {
    return null;
  }
  const current = new URL(request.url);
  const publicOrigin = new URL(origin);
  const target = new URL(`${pathname}${current.search}`, publicOrigin);
  if (target.origin !== publicOrigin.origin) return null;

  const canonical = new Request(target, request);
  canonical.headers.set("host", publicOrigin.host);
  if (request.headers.has("x-forwarded-host")) {
    canonical.headers.set("x-forwarded-host", publicOrigin.host);
  }
  if (request.headers.has("x-forwarded-proto")) {
    canonical.headers.set(
      "x-forwarded-proto",
      publicOrigin.protocol.slice(0, -1),
    );
  }
  return canonical;
}

/** Throw instead of returning a request when canonical validation fails. */
export function requireCanonicalAuthRequest(
  request: Request,
  pathname?: string,
  options: CanonicalAuthRequestOptions = {},
): Request {
  const canonical = canonicalizeAuthRequest(request, pathname, options);
  if (!canonical) throw new AuthRequestOriginError();
  return canonical;
}

/** Throw before any session lookup or development-identity fallback. */
export function assertAllowedAuthRequest(request: Request): void {
  if (!allowedAuthRequestOrigin(request)) throw new AuthRequestOriginError();
}

/** Return a 403 for an untrusted/invalid public host before Better Auth runs. */
export function rejectInvalidAuthRequest(
  request: Request,
  allowedHosts?: string[],
  trustProxyHeaders = shouldTrustAuthProxyHeaders(),
  sandboxId = process.env.E2B_SANDBOX_ID,
): Response | null {
  return allowedAuthRequestOrigin(request, allowedHosts, trustProxyHeaders, sandboxId)
    ? null
    : new Response("Forbidden", { status: 403 });
}
