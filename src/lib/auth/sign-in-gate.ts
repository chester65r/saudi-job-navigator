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
};

export function resolveAuthConfiguration(status: PublicAuthStatus): {
  configured: boolean;
  devFallbackBlocked: boolean;
} {
  const devFallbackBlocked = status.explicitlyDisabled && !status.devFallbackAllowed;
  return {
    configured: status.configured || status.devFallbackAllowed,
    devFallbackBlocked,
  };
}
