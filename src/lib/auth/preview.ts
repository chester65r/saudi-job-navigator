/** Server-only OAuth settings for the interactive preview. Never import client-side. */
import {
  betterAuthPreviewHosts,
  configuredAuthHostPatterns,
  isSharedPathPreviewHostname,
  withBetterAuthHostVariants,
} from "./preview-host.ts";

export const PREVIEW_CLIENT_ID = process.env.GROK_PREVIEW_CLIENT_ID?.trim() || "";
export const PREVIEW_CLIENT_SECRET = process.env.GROK_PREVIEW_CLIENT_SECRET?.trim() || "";
export const GROK_ISSUER_DEFAULT = "https://auth.grok.me";

/**
 * Better Auth derives callbacks as /api/auth/callback/<providerId>.
 * Sandbox auth uses the exact host derived from E2B_SANDBOX_ID. Shared
 * path-based origins are excluded even when explicitly configured: their UI
 * preview support must not turn into a shared-cookie/storage auth boundary.
 */
const configuredHosts = configuredAuthHostPatterns().filter((pattern) => {
  const hostname = pattern.replace(/^\*\./, "").split(":", 1)[0] ?? "";
  return !isSharedPathPreviewHostname(hostname);
});

export const PREVIEW_ALLOWED_HOSTS: string[] = withBetterAuthHostVariants([
  ...betterAuthPreviewHosts(process.env.E2B_SANDBOX_ID),
  ...configuredHosts,
]);
