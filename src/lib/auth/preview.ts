/** Server-only OAuth settings for the interactive preview. Never import client-side. */
import { betterAuthPreviewHosts, configuredAuthHostPatterns } from "./preview-host.ts";

export const PREVIEW_CLIENT_ID = process.env.GROK_PREVIEW_CLIENT_ID?.trim() || "";
export const PREVIEW_CLIENT_SECRET = process.env.GROK_PREVIEW_CLIENT_SECRET?.trim() || "";
export const GROK_ISSUER_DEFAULT = "https://auth.grok.me";

/**
 * Better Auth derives callbacks as /api/auth/callback/<providerId>.
 * Keep wildcard preview support for the platform and augment it with exact
 * deployment hosts through BETTER_AUTH_ALLOWED_HOSTS.
 */
export const PREVIEW_ALLOWED_HOSTS: string[] = [
  ...new Set([
    ...betterAuthPreviewHosts(),
    ...configuredAuthHostPatterns(),
  ]),
];
