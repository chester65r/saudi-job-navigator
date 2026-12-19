import { useEffect, useState, type ReactNode } from "react";
import {
  AuthStatusContext,
  type AuthStatusState,
} from "./auth-status-context";
import { authOriginAllowed } from "./client";
import { getAuthStatus } from "./status";

const INITIAL_STATE: AuthStatusState = {
  loading: true,
  status: null,
  error: false,
};

/**
 * Load public auth policy once for the whole app. The initial server and
 * hydration renders are both pending; no development identity is exposed until
 * the server confirms the request origin and fallback eligibility.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthStatusState>(INITIAL_STATE);

  useEffect(() => {
    let cancelled = false;
    if (!authOriginAllowed) {
      setState({ loading: false, status: null, error: false });
      return () => {
        cancelled = true;
      };
    }

    void getAuthStatus().then(
      (status) => {
        if (!cancelled) setState({ loading: false, status, error: false });
      },
      () => {
        if (!cancelled) setState({ loading: false, status: null, error: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AuthStatusContext.Provider value={state}>
      {children}
    </AuthStatusContext.Provider>
  );
}
