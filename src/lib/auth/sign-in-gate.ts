import { isSharedPathPreviewHostname } from "../preview-path-prefix.ts";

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

/**
 * Resolve browser auth eligibility separately from the VITE_AUTH_ENABLED flag.
 * In particular, a blocked origin must never turn an enabled/auth-disabled flag
 * into the shared development identity. No hostname (SSR) also fails closed.
 */
export function resolveBrowserAuthPolicy(
  explicitlyDisabled: boolean,
  hostname: string | undefined,
): BrowserAuthPolicy {
  const authOriginAllowed =
    hostname !== undefined && !isSharedPathPreviewHostname(hostname);
  return {
    authOriginAllowed,
    authEnabled: authOriginAllowed && !explicitlyDisabled,
    devFallbackAllowed: authOriginAllowed && explicitlyDisabled,
  };
}
