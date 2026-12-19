/** Hostnames used by interactive previews, never by deployed custom domains. */
export const PREVIEW_HOST_PATTERNS = [
  ".e2b.app",
  ".grok-sandbox.com",
  "preview.grok.genai.mil",
  "preview.grok.mil",
  "preview.grokgsac.com",
] as const;

export function isLivePreviewHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return (
    host.endsWith(".e2b.app") ||
    host.endsWith(".grok-sandbox.com") ||
    host === "preview.grok.genai.mil" ||
    host === "preview.grok.mil" ||
    host === "preview.grokgsac.com"
  );
}

/** Better Auth wildcard syntax, derived from the Vite host patterns. */
export function betterAuthPreviewHosts(): string[] {
  return PREVIEW_HOST_PATTERNS.map((host) =>
    host.startsWith(".") ? `*${host}` : host,
  );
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
