import type { LocationRewrite } from "@tanstack/react-router";

/**
 * These origins host many applications under different path prefixes. They are
 * suitable for UI previews, but never for authentication: cookies with Path=/
 * and origin-scoped storage would be shared by every application on the origin.
 */
export const SHARED_PATH_PREVIEW_HOSTS = [
  "preview.grok.genai.mil",
  "preview.grok.mil",
  "preview.grokgsac.com",
] as const;

const SHARED_PATH_PREVIEW_HOST_SET = new Set<string>(SHARED_PATH_PREVIEW_HOSTS);

export function normalizePreviewHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

export function isSharedPathPreviewHostname(hostname: string): boolean {
  return SHARED_PATH_PREVIEW_HOST_SET.has(normalizePreviewHostname(hostname));
}

/**
 * Path-based preview hosts serve the dev server under `/{port_id}/` and strip
 * that prefix before forwarding, so SSR sees `/` while the browser URL keeps the
 * prefix. TanStack Start resets `basepath` on hydration, so a `rewrite` keeps
 * client routing and generated links aligned with the public URL.
 */
const PORT_ID_PREFIX = /^\/hds-[a-z0-9]+-\d+-[a-z0-9]+(?=\/|$)/i;

export function previewPathPrefix(hostname: string, pathname: string): string | undefined {
  if (!isSharedPathPreviewHostname(hostname)) return undefined;
  return PORT_ID_PREFIX.exec(pathname)?.[0];
}

export function prefixRewrite(prefix: string): LocationRewrite {
  return {
    input: ({ url }) => {
      if (url.pathname === prefix) url.pathname = "/";
      else if (url.pathname.startsWith(`${prefix}/`))
        url.pathname = url.pathname.slice(prefix.length);
      return url;
    },
    output: ({ url }) => {
      url.pathname = `${prefix}${url.pathname}`;
      return url;
    },
  };
}

export function previewPathRewrite(): LocationRewrite | undefined {
  if (typeof window === "undefined") return undefined;
  const prefix = previewPathPrefix(window.location.hostname, window.location.pathname);
  return prefix ? prefixRewrite(prefix) : undefined;
}
