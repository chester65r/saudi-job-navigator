import { createContext, useContext } from "react";
import type { GrokProvider } from "./providers";
import type { PublicAuthStatus } from "./sign-in-gate";

export type AuthStatusResult = PublicAuthStatus & {
  providers: readonly GrokProvider[];
};

export type AuthStatusState = {
  loading: boolean;
  status: AuthStatusResult | null;
  error: boolean;
};

export const AuthStatusContext = createContext<AuthStatusState | null>(null);

export function useAuthStatusState(): AuthStatusState {
  const state = useContext(AuthStatusContext);
  if (!state) throw new Error("useAuthStatusState must be used within AuthProvider");
  return state;
}
