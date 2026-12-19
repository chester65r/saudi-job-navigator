import {
  isSharedPathPreviewHostname,
  normalizePreviewHostname,
  SHARED_PATH_PREVIEW_HOSTS,
} from "../preview-path-prefix.ts";

export { isSharedPathPreviewHostname, SHARED_PATH_PREVIEW_HOSTS } from "../preview-path-prefix.ts";

/** Hostnames used by interactive UI previews, never by deployed custom domains. */
export const PREVIEW_HOST_PATTERNS = [
  ".e2b.app",
  ".grok-sandbox.com",
  ...SHARED_PATH_PREVIEW_HOSTS,
] as const;

export function isLivePreviewHostname(hostname: string): boolean {
  const host = normalizePreviewHostname(hostname);
  return (
    host.endsWith(".e2b.app") ||
    host.endsWith(".grok-sandbox.com") ||
    isSharedPathPreviewHostname(host)
  );
}

export function isE2BPreviewHostname(hostname: string): boolean {
  const host = normalizePreviewHostname(hostname);
  return host.length > ".e2b.app".length && host.endsWith(".e2b.app");
}

/**
 * Return the only E2B hostname eligible for auth in this sandbox. The port is
 * part of the public hostname, not a wildcard suffix that another tenant can
 * choose. Invalid or absent metadata fails closed.
 */
export function sandboxPreviewHostname(
  sandboxId: string | undefined,
  port = 8080,
): string | null {
  const id = sandboxId?.trim().toLowerCase();
  if (
    !id ||
    id.length > 63 ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(id) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return null;
  }
  return `${port}-${id}.e2b.app`;
}

export function isExpectedSandboxHostname(
  hostname: string,
  sandboxId: string | undefined,
): boolean {
  const expected = sandboxPreviewHostname(sandboxId);
  return expected !== null && normalizePreviewHostname(hostname) === expected;
}

/**
 * Default Better Auth hosts are exact, not preview wildcards. Additional
 * deployment hosts must be explicitly configured; shared path origins are
 * rejected separately by the request guard even if someone adds them here.
 */
export function betterAuthPreviewHosts(sandboxId?: string): string[] {
  const exactSandboxHost = sandboxPreviewHostname(sandboxId);
  return exactSandboxHost ? [exactSandboxHost] : [];
}

/**
 * Add the DNS-equivalent trailing-dot form for Better Auth's own raw Host
 * matcher. URL parsing removes default ports and lowercases names, but preserves
 * a trailing dot; Better Auth's proxy-header validator can reject that raw form.
 * Keep the public origin unchanged and make the internal matcher accept both
 * spellings instead of redirecting OAuth to a different cookie origin.
 */
export function withTrailingDotHostVariants(
  patterns: readonly string[],
): string[] {
  const result = [...patterns];
  for (const pattern of patterns) {
    // IPv6 literals and IPv4 addresses are not DNS names with a trailing-dot
    // spelling. URL parsing already canonicalizes the latter.
    if (pattern.startsWith("[")) continue;
    const portAt = pattern.lastIndexOf(":");
    const port = portAt >= 0 && /^:(?:\d+|\*)$/.test(pattern.slice(portAt))
      ? pattern.slice(portAt)
      : "";
    const hostname = port ? pattern.slice(0, portAt) : pattern;
    if (
      !hostname ||
      hostname.endsWith(".") ||
      /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname) ||
      !/^[a-z0-9*?._-]+$/i.test(hostname)
    ) {
      continue;
    }
    result.push(`${hostname}.${port}`);
  }
  return [...new Set(result)];
}

/** Align Better Auth's raw matcher with URL default-port normalization. */
export function withBetterAuthHostVariants(
  patterns: readonly string[],
): string[] {
  const withDotVariants = withTrailingDotHostVariants(patterns);
  const result = [...withDotVariants];
  for (const pattern of withDotVariants) {
    if (pattern.endsWith(":*")) {
      result.push(pattern.slice(0, -2));
      continue;
    }
    const portAt = pattern.lastIndexOf(":");
    const port = portAt >= 0 ? pattern.slice(portAt) : "";
    if (/^:\d+$/.test(port)) {
      if (port === ":80" || port === ":443") {
        result.push(pattern.slice(0, portAt));
      }
    } else {
      // An exact no-port pattern also represents either protocol's default port.
      result.push(`${pattern}:80`, `${pattern}:443`);
    }
  }
  return [...new Set(result)];
}

export function configuredAuthHostPatterns(
  value = process.env.BETTER_AUTH_ALLOWED_HOSTS,
): string[] {
  const configured = value?.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean) ?? [];
  for (const host of configured) {
    if (!/^(\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/.test(host)) {
      throw new Error(`Invalid BETTER_AUTH_ALLOWED_HOSTS entry: ${host}`);
    }
  }
  return [...new Set(configured)];
}

/**
 * Reject a configured pattern when it covers a shared path-preview origin.
 * Matching the suffix after removing `*.` is insufficient: `*.grok.mil` covers
 * `preview.grok.mil`, while its parent `grok.mil` does not equal that host.
 * Keep unrelated custom-domain wildcards intact for legitimate deployments.
 */
export function excludesSharedPathPreviewOrigins(pattern: string): boolean {
  if (typeof pattern !== "string") return false;
  let normalizedPattern: string;
  try {
    const parsed = configuredAuthHostPatterns(pattern);
    if (parsed.length !== 1) return false;
    normalizedPattern = parsed[0]!;
  } catch {
    // Direct callers must fail closed too; the normal configuration path
    // intentionally throws for invalid entries before reaching this filter.
    return false;
  }
  const hostname = normalizePreviewHostname(normalizedPattern.split(":", 1)[0] ?? "");
  // Keep this guard even though the parser currently enforces the same form:
  // only a leading *.suffix wildcard can be evaluated safely, never a bare or
  // embedded wildcard (including wildcard ports such as `*.example.org:*`).
  if (/[*?]/.test(normalizedPattern) && !normalizedPattern.startsWith("*.")) {
    return false;
  }
  return !SHARED_PATH_PREVIEW_HOSTS.some((host) =>
    hostname === host ||
    (hostname.startsWith("*.") && host.endsWith(hostname.slice(1)))
  );
}

/** Convert Better Auth host syntax to Vite's hostname allowlist syntax. */
export function viteAuthHostPattern(pattern: string): string {
  if (pattern.startsWith("*.")) return `.${pattern.slice(2).split(":", 1)[0]}`;
  return new URL(`https://${pattern}`).hostname;
}
