import {
  isSharedPathPreviewHostname,
  previewPathPrefix,
} from "../preview-path-prefix.ts";

export const AUTH_API_PATH = "/api/auth";
export const AUTH_POPUP_PATH = "/auth/popup";
export const AUTH_ORIGIN_BLOCKED_MESSAGE =
  "Sign-in is unavailable on shared path-based preview origins; use a dedicated app origin.";

export type AuthRequestMatch = {
  kind: "api" | "popup" | "invalid";
  prefix: string;
  rootPath: string;
};

/** Normalize an application mount prefix: "" or "/segment[/segment...]". */
export function normalizeAppPrefix(value: string): string {
  const prefix = value.trim();
  if (!prefix || prefix === "/") return "";
  if (
    prefix.length > 200 ||
    !prefix.startsWith("/") ||
    prefix.endsWith("/") ||
    !/^\/[A-Za-z0-9][A-Za-z0-9._~!-]*(\/[A-Za-z0-9][A-Za-z0-9._~!-]*)*$/.test(prefix) ||
    prefix.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new Error(`Invalid auth path prefix: ${value}`);
  }
  return prefix;
}

/**
 * Accept either a public app URL or a full Better Auth URL and return the full
 * auth endpoint. Better Auth treats any URL path as significant, so passing an
 * app prefix without appending /api/auth would silently move every endpoint.
 */
export function normalizeAuthBaseURL(value: string): string {
  const url = new URL(value.trim());
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("BETTER_AUTH_URL must be a credential-free HTTP(S) URL without query or fragment");
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (path.includes(`${AUTH_API_PATH}/`)) {
    throw new Error("BETTER_AUTH_URL must end at /api/auth, not a child endpoint");
  }
  const authPath = path.endsWith(AUTH_API_PATH)
    ? path
    : `${path}${AUTH_API_PATH}`;
  // Validate the application portion using the same rules as request prefixes.
  const prefix = authPath.slice(0, -AUTH_API_PATH.length);
  normalizeAppPrefix(prefix);
  return `${url.origin}${authPath}`;
}

export function authBasePath(value: string): string {
  return new URL(normalizeAuthBaseURL(value)).pathname;
}

export function appPrefixFromAuthBaseURL(value: string): string {
  const path = authBasePath(value);
  return normalizeAppPrefix(path.slice(0, -AUTH_API_PATH.length));
}

function matchRootPath(rootPath: string, prefix: string): AuthRequestMatch | null {
  if (rootPath === AUTH_API_PATH || rootPath.startsWith(`${AUTH_API_PATH}/`)) {
    return { kind: "api", prefix, rootPath };
  }
  if (rootPath === AUTH_POPUP_PATH) {
    return { kind: "popup", prefix, rootPath };
  }
  return null;
}

function invalidPrefix(): AuthRequestMatch {
  return { kind: "invalid", prefix: "", rootPath: "" };
}

export function isAuthRequestCandidate(request: Request): boolean {
  const pathname = new URL(request.url).pathname;
  return (
    /(?:^|\/)api\/auth(?:\/|$)/.test(pathname) ||
    /(?:^|\/)auth\/popup\/?$/.test(pathname)
  );
}

/**
 * Match root or mounted auth endpoints. A proxy that strips the public prefix
 * must supply X-Forwarded-Prefix; path-based previews can also be recognized
 * directly from their URL. Unknown custom prefixes require explicit config.
 */
export function matchAuthRequest(
  request: Request,
  configuredPrefix = "",
): AuthRequestMatch | null {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const configured = normalizeAppPrefix(configuredPrefix);
  const forwardedHeader = request.headers.get("x-forwarded-prefix");
  let forwarded: string | undefined;
  if (forwardedHeader !== null) {
    try {
      forwarded = normalizeAppPrefix(forwardedHeader);
    } catch {
      return invalidPrefix();
    }
  }

  const pathPrefix = previewPathPrefix(url.hostname, pathname);
  if (forwarded !== undefined) {
    if (configured) {
      if (forwarded !== configured) return invalidPrefix();
    } else if (previewPathPrefix(url.hostname, forwarded) !== forwarded) {
      return invalidPrefix();
    }
  }

  const prefix = configured || forwarded || pathPrefix || "";
  if (prefix && (pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return matchRootPath(pathname.slice(prefix.length) || "/", prefix);
  }
  // The proxy stripped the prefix. Only a validated forwarded/configured
  // prefix may cause the root path to be mounted back onto the public URL.
  if ((forwarded !== undefined || configured) && prefix) {
    return matchRootPath(pathname, prefix);
  }
  if (!prefix) return matchRootPath(pathname, "");
  return null;
}

/** Canonical public auth URL for an already host-validated request. */
export function requestAuthBaseURL(
  request: Request,
  configuredPrefix = "",
): string | null {
  const url = new URL(request.url);
  // Matching still identifies auth candidates so the dispatcher can return a
  // deliberate 403; no auth context or callback URL is created for shared hosts.
  if (isSharedPathPreviewHostname(url.hostname)) return null;
  const match = matchAuthRequest(request, configuredPrefix);
  if (!match || match.kind === "invalid" || !match.prefix) return null;
  return normalizeAuthBaseURL(`${url.origin}${match.prefix}`);
}

export type BrowserAuthURLs = {
  authBaseURL: string;
  appOrigin: string;
  appPrefix: string;
};

/** Resolve same-origin browser endpoints from the current URL or public config. */
export function resolveBrowserAuthURLs(
  location: { origin: string; hostname: string; pathname: string },
  configuredBaseURL?: string,
): BrowserAuthURLs {
  if (isSharedPathPreviewHostname(location.hostname)) {
    throw new Error(AUTH_ORIGIN_BLOCKED_MESSAGE);
  }
  const pathPrefix = previewPathPrefix(location.hostname, location.pathname) ?? "";
  const authBaseURL = normalizeAuthBaseURL(
    configuredBaseURL?.trim() || `${location.origin}${pathPrefix}`,
  );
  const parsed = new URL(authBaseURL);
  if (parsed.origin !== location.origin) {
    throw new Error("VITE_AUTH_BASE_URL must use the same origin as the app");
  }
  return {
    authBaseURL,
    appOrigin: parsed.origin,
    appPrefix: appPrefixFromAuthBaseURL(authBaseURL),
  };
}

/** Resolve a root-relative app destination without dropping its mount prefix. */
export function resolveAppDestination(urls: BrowserAuthURLs, destination = "/"): string {
  if (!destination.startsWith("/") || destination.startsWith("//")) return destination;
  return `${urls.appOrigin}${urls.appPrefix}${destination}`;
}
