import { normalizeAuthBaseURL } from "./auth-url.ts";
import { normalizePreviewHostname } from "../preview-path-prefix.ts";
import {
  configuredAuthHostPatterns,
  excludesSharedPathPreviewOrigins,
  isE2BPreviewHostname,
  isSharedPathPreviewHostname,
  sandboxPreviewHostname,
} from "./preview-host.ts";

export const LOOPBACK_AUTH_HOSTS = [
  "localhost:*",
  "127.0.0.1:*",
  "[::1]:*",
] as const;

/** Public, non-secret host metadata shared by the server guard and browser. */
export type PublicAuthHostPolicy = {
  allowedHosts: string[];
  sandboxHostname: string | null;
};

export type AuthHostPolicyOptions = {
  sandboxId?: string;
  allowedHosts?: string;
  baseURL?: string;
};

function isCanonicalIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  return parts.length === 4 && parts.every((part) =>
    /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255
  );
}

function isValidDnsHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253 || hostname.startsWith(".") ||
    hostname.includes("..")) return false;
  return hostname.split(".").every((label) =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
  );
}

export function normalizeAuthHost(
  host: string,
  protocol = "https",
): string | null {
  const normalizedProtocol = protocol.replace(/:$/, "").toLowerCase();
  if (
    !host ||
    host.length > 255 ||
    host.trim() !== host ||
    host.endsWith(":") ||
    /[\s\\/@,?#%]/.test(host) ||
    (normalizedProtocol !== "http" && normalizedProtocol !== "https")
  ) {
    return null;
  }
  try {
    const parsed = new URL(`${normalizedProtocol}://${host}`);
    if (parsed.username || parsed.password || parsed.pathname !== "/" ||
      parsed.port === "0") return null;
    const parsedHostname = parsed.hostname.toLowerCase();
    const hostname = parsedHostname.replace(/\.$/, "");
    if (!hostname) return null;

    if (parsedHostname.startsWith("[")) {
      // URL parsing validates the IPv6 literal and canonicalizes its spelling.
      if (!/^\[[0-9a-f:.]+\]$/.test(parsedHostname)) return null;
    } else {
      if (!isValidDnsHostname(hostname)) return null;
      if (isCanonicalIpv4(hostname)) {
        // Do not let URL's legacy numeric-host parsing turn 127.1, decimal,
        // hexadecimal, or zero-padded addresses into a different allowlist entry.
        const rawHostname = host.replace(/:\d+$/, "").replace(/\.$/, "");
        if (rawHostname.toLowerCase() !== hostname) return null;
      }
    }
    return `${hostname}${parsed.port ? `:${parsed.port}` : ""}`;
  } catch {
    return null;
  }
}

function hasNumericPort(host: string): boolean {
  return host.startsWith("[") ? /\]:\d+$/.test(host) : /:\d+$/.test(host);
}

/** Match the exact/wildcard host syntax accepted by Better Auth. */
export function matchesAuthHostPattern(
  host: string,
  pattern: string,
  protocol = "https",
): boolean {
  const normalizedHost = normalizeAuthHost(host, protocol);
  const normalizedPattern = pattern.trim().toLowerCase();
  if (!normalizedHost || !normalizedPattern) return false;

  let candidatePattern = normalizedPattern;
  if (!/[*?]/.test(candidatePattern)) {
    candidatePattern = normalizeAuthHost(candidatePattern, protocol) ?? "";
  }
  if (!candidatePattern) return false;
  // URL normalization drops a default port. A wildcard port includes that
  // no-port spelling as well as an explicit non-default port.
  if (candidatePattern.endsWith(":*") && !hasNumericPort(normalizedHost)) {
    candidatePattern = candidatePattern.slice(0, -2);
  }
  if (!/[*?]/.test(candidatePattern)) return normalizedHost === candidatePattern;

  const expression = candidatePattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\*/g, ".*")
    .replace(/\\\?/g, ".");
  return new RegExp(`^${expression}$`).test(normalizedHost);
}

export function isLoopbackAuthHostname(hostname: string): boolean {
  const host = normalizePreviewHostname(hostname).replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/**
 * Build the complete public host policy from non-secret deployment metadata.
 * Invalid explicit configuration throws instead of silently widening access.
 */
export function createPublicAuthHostPolicy(
  options: AuthHostPolicyOptions = {},
): PublicAuthHostPolicy {
  const sandboxHostname = sandboxPreviewHostname(options.sandboxId);
  const configuredHosts = configuredAuthHostPatterns(options.allowedHosts ?? "").filter(
    excludesSharedPathPreviewOrigins,
  );

  let baseHost: string | null = null;
  if (options.baseURL?.trim()) {
    const baseURL = new URL(normalizeAuthBaseURL(options.baseURL));
    if (isSharedPathPreviewHostname(baseURL.hostname)) {
      throw new Error("BETTER_AUTH_URL cannot use a shared path-preview origin");
    }
    baseHost = normalizeAuthHost(baseURL.host, baseURL.protocol);
    if (!baseHost) throw new Error("BETTER_AUTH_URL has an invalid host");
  }

  return {
    allowedHosts: [...new Set([
      ...(sandboxHostname ? [sandboxHostname] : []),
      ...configuredHosts,
      ...(baseHost ? [baseHost] : []),
      ...LOOPBACK_AUTH_HOSTS,
    ])],
    sandboxHostname,
  };
}

/** Browser/server invariant for dedicated E2B preview tenants. */
export function isAllowedSandboxHostname(
  hostname: string,
  expectedHostname: string | null,
): boolean {
  const host = normalizePreviewHostname(hostname);
  if (!isE2BPreviewHostname(host)) return true;
  return expectedHostname !== null && host === normalizePreviewHostname(expectedHostname);
}
