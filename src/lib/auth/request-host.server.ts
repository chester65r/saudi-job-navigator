import { matchesHostPattern } from "better-auth";
import {
  isE2BPreviewHostname,
  isExpectedSandboxHostname,
  isSharedPathPreviewHostname,
  sandboxPreviewHostname,
} from "./preview-host.ts";
import { PREVIEW_ALLOWED_HOSTS } from "./preview.ts";

const LOOPBACK_HOSTS = ["localhost:*", "127.0.0.1:*", "[::1]:*"];

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function configuredBaseHost(): string[] {
  const value = process.env.BETTER_AUTH_URL?.trim();
  if (!value) return [];
  try {
    const url = new URL(value);
    return url.host ? [url.host] : [];
  } catch {
    return [];
  }
}

function defaultAllowedHosts(sandboxId = process.env.E2B_SANDBOX_ID): string[] {
  const exactSandboxHost = sandboxPreviewHostname(sandboxId);
  return [...new Set([
    ...PREVIEW_ALLOWED_HOSTS,
    ...(exactSandboxHost ? [exactSandboxHost] : []),
    ...LOOPBACK_HOSTS,
    ...configuredBaseHost(),
  ])];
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
  try {
    const parsed = new URL(`${protocol}://${host}`);
    if (parsed.username || parsed.password || parsed.pathname !== "/") return null;
    return parsed;
  } catch {
    return null;
  }
}

function comparableHost(url: URL): string {
  return url.host.toLowerCase().replace(/\.$/, "");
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
  const protocol = (trustProxyHeaders && forwardedProto) || requestURL.protocol.slice(0, -1);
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
  if (
    (isE2BPreviewHostname(hostname) && !isExpectedSandboxHostname(hostname, sandboxId)) ||
    (isE2BPreviewHostname(requestURL.hostname) &&
      !isExpectedSandboxHostname(requestURL.hostname, sandboxId))
  ) {
    return null;
  }

  const hosts = allowedHosts ?? defaultAllowedHosts(sandboxId);
  if (!hosts.some((pattern) => matchesHostPattern(host, pattern))) return null;
  if (protocol === "http" && !isLoopbackHostname(hostname)) return null;
  return parsed.origin;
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
