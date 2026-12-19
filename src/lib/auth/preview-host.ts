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

/** Validate additional Better Auth host patterns from the environment. */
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

/** Convert Better Auth host syntax to Vite's hostname allowlist syntax. */
export function viteAuthHostPattern(pattern: string): string {
  if (pattern.startsWith("*.")) return `.${pattern.slice(2).split(":", 1)[0]}`;
  return new URL(`https://${pattern}`).hostname;
}
