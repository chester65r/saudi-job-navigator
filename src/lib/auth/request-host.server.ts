import { matchesHostPattern } from "better-auth";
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

function defaultAllowedHosts(): string[] {
  return [...PREVIEW_ALLOWED_HOSTS, ...LOOPBACK_HOSTS, ...configuredBaseHost()];
}

/** Forwarded headers are opt-in so direct clients cannot spoof a public host. */
export function shouldTrustAuthProxyHeaders(): boolean {
  return process.env.AUTH_TRUST_PROXY_HEADERS?.trim().toLowerCase() === "true";
}

/** Return the validated public origin, or null when the request must be rejected. */
export function allowedAuthRequestOrigin(
  request: Request,
  allowedHosts: string[] = defaultAllowedHosts(),
  trustProxyHeaders = shouldTrustAuthProxyHeaders(),
): string | null {
  const forwardedHost = request.headers.get("x-forwarded-host")?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.trim();
  const hasForwardedHost = request.headers.has("x-forwarded-host");
  const hasForwardedProto = request.headers.has("x-forwarded-proto");

  // Proxy headers must be explicitly trusted and complete. Better Auth also
  // requires both values before it uses them for dynamic callback generation.
  if ((hasForwardedHost || hasForwardedProto) && !trustProxyHeaders) return null;
  if (hasForwardedHost !== hasForwardedProto) return null;

  const host = (trustProxyHeaders && forwardedHost) || request.headers.get("host")?.trim() || new URL(request.url).host;
  const protocol = (trustProxyHeaders && forwardedProto) || new URL(request.url).protocol.slice(0, -1);

  let parsed: URL;
  try {
    if (
      !host ||
      host.length > 255 ||
      /[\s\\/@,?#]/.test(host) ||
      (protocol !== "http" && protocol !== "https")
    ) {
      return null;
    }
    parsed = new URL(`${protocol}://${host}`);
    if (parsed.username || parsed.password || parsed.pathname !== "/") return null;
  } catch {
    return null;
  }

  if (!allowedHosts.some((pattern) => matchesHostPattern(host, pattern))) return null;
  if (protocol === "http" && !isLoopbackHostname(parsed.hostname)) return null;
  return parsed.origin;
}

/** Return a 403 for an untrusted/invalid public host before Better Auth runs. */
export function rejectInvalidAuthRequest(
  request: Request,
  allowedHosts: string[] = defaultAllowedHosts(),
  trustProxyHeaders = shouldTrustAuthProxyHeaders(),
): Response | null {
  return allowedAuthRequestOrigin(request, allowedHosts, trustProxyHeaders)
    ? null
    : new Response("Forbidden", { status: 403 });
}
