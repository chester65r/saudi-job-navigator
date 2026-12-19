import {
  isSharedPathPreviewHostname,
  normalizePreviewHostname,
} from "../preview-path-prefix.ts";
import {
  isAllowedSandboxHostname,
  isLoopbackAuthHostname,
  matchesAuthHostPattern,
  normalizeAuthHost,
  type PublicAuthHostPolicy,
} from "./host-policy.ts";

export type SignInGateState = "pending" | "signed_in" | "signed_out";

export type SignInGateInput = {
  isPending: boolean;
  hasUser: boolean;
};

export function resolveSignInGateState(
  input: SignInGateInput,
): SignInGateState {
  if (input.isPending) return "pending";
  return input.hasUser ? "signed_in" : "signed_out";
}

export type PublicAuthStatus = {
  configured: boolean;
  explicitlyDisabled: boolean;
  devFallbackAllowed: boolean;
  /** False when the current request origin cannot safely use auth. */
  authOriginAllowed: boolean;
};

export function resolveAuthConfiguration(status: PublicAuthStatus): {
  configured: boolean;
  devFallbackBlocked: boolean;
  authOriginAllowed: boolean;
} {
  const authOriginAllowed = status.authOriginAllowed;
  const devFallbackAllowed = authOriginAllowed && status.devFallbackAllowed;
  return {
    configured: authOriginAllowed && (status.configured || devFallbackAllowed),
    devFallbackBlocked:
      authOriginAllowed && status.explicitlyDisabled && !status.devFallbackAllowed,
    authOriginAllowed,
  };
}

export type BrowserAuthPolicy = {
  authOriginAllowed: boolean;
  authEnabled: boolean;
  devFallbackAllowed: boolean;
};

export type ResolvedUserState<T> = {
  user: T | null;
  isPending: boolean;
};

/** Resolve identity only after browser and server policy both succeed. */
export function resolveUserForAuthStatus<T>(input: {
  statusLoading: boolean;
  statusError: boolean;
  status: PublicAuthStatus | null;
  browserPolicy: BrowserAuthPolicy;
  sessionState: ResolvedUserState<T>;
  devUser: T;
}): ResolvedUserState<T> {
  const pending = { user: null, isPending: true };
  const signedOut = { user: null, isPending: false };
  if (input.statusLoading) return pending;
  if (input.statusError || !input.status) return signedOut;
  if (!input.status.authOriginAllowed || !input.browserPolicy.authOriginAllowed) {
    return signedOut;
  }

  if (input.status.explicitlyDisabled || !input.browserPolicy.authEnabled) {
    const devFallbackAllowed =
      input.status.explicitlyDisabled &&
      input.status.devFallbackAllowed &&
      input.browserPolicy.devFallbackAllowed;
    return devFallbackAllowed
      ? { user: input.devUser, isPending: false }
      : signedOut;
  }
  return input.sessionState;
}

export type BrowserAuthLocation = {
  host: string;
  protocol: string;
};

const BLOCKED_BROWSER_POLICY: BrowserAuthPolicy = {
  authOriginAllowed: false,
  authEnabled: false,
  devFallbackAllowed: false,
};

/**
 * Apply the same public host metadata as the server guard. Proxy/request
 * validation remains server-side; the server status is still required before
 * the development identity is exposed.
 */
export function resolveBrowserAuthPolicy(
  explicitlyDisabled: boolean,
  location: BrowserAuthLocation | undefined,
  policy: PublicAuthHostPolicy,
): BrowserAuthPolicy {
  if (!location) return { ...BLOCKED_BROWSER_POLICY };
  const protocol = location.protocol.replace(/:$/, "").toLowerCase();
  const host = normalizeAuthHost(location.host, protocol);
  if (!host || (protocol !== "http" && protocol !== "https")) {
    return { ...BLOCKED_BROWSER_POLICY };
  }
  const hostname = normalizePreviewHostname(
    new URL(`${protocol}://${host}`).hostname,
  );
  const authOriginAllowed =
    !isSharedPathPreviewHostname(hostname) &&
    isAllowedSandboxHostname(hostname, policy.sandboxHostname) &&
    policy.allowedHosts.some((pattern) =>
      matchesAuthHostPattern(host, pattern, protocol)
    ) &&
    (protocol === "https" || isLoopbackAuthHostname(hostname));
  return {
    authOriginAllowed,
    authEnabled: authOriginAllowed && !explicitlyDisabled,
    devFallbackAllowed: authOriginAllowed && explicitlyDisabled,
  };
}
