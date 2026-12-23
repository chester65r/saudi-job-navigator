import { createServerFn } from "@tanstack/react-start";
import { GROK_PROVIDERS, type GrokProvider } from "./providers.ts";

const GOOGLE_PROVIDER: GrokProvider = {
  providerId: "google",
  idp: "google",
  label: "Google",
};

export type AuthStatusConfig = {
  authConfigured: boolean;
  grokOAuthEnabled: boolean;
  standaloneGoogleEnabled: boolean;
  explicitlyDisabled: boolean;
  databaseConfigured: boolean;
  /** Production without a durable database: sign-in could not be stored. */
  databaseMissing?: boolean;
};

/** Pure response mapping, exported so missing-context behavior is testable. */
export function resolveAuthStatus(
  request: Request | null,
  config: AuthStatusConfig,
  isOriginAllowed: (request: Request) => boolean,
) {
  // This endpoint is intentionally public, so it must not advertise OAuth or a
  // development fallback without a validated inbound request origin.
  const authOriginAllowed = request !== null && isOriginAllowed(request);
  const providers: GrokProvider[] = !authOriginAllowed || config.databaseMissing
    ? []
    : config.grokOAuthEnabled
      ? [...GROK_PROVIDERS]
      : config.standaloneGoogleEnabled
        ? [GOOGLE_PROVIDER]
        : [];
  return {
    configured: authOriginAllowed && config.authConfigured && !config.databaseMissing,
    providers,
    explicitlyDisabled: config.explicitlyDisabled,
    devFallbackAllowed:
      authOriginAllowed && config.explicitlyDisabled && !config.databaseConfigured,
    authOriginAllowed,
  };
}

async function authStatusHandler() {
  const [
    { authConfigured, grokOAuthEnabled, standaloneGoogleEnabled },
    { tryGetRequestContext },
    { allowedAuthRequestOrigin },
    { databaseMissing },
  ] = await Promise.all([
    import("./server"),
    import("./request-context.server"),
    import("./request-host.server"),
    import("../db"),
  ]);
  return resolveAuthStatus(
    tryGetRequestContext(),
    {
      authConfigured,
      grokOAuthEnabled,
      standaloneGoogleEnabled,
      explicitlyDisabled: process.env.VITE_AUTH_ENABLED?.trim() === "false",
      databaseConfigured: Boolean(process.env.DATABASE_URL?.trim()),
      databaseMissing,
    },
    (request) => allowedAuthRequestOrigin(request) !== null,
  );
}

/** Public, non-sensitive setup state; never returns credentials or session data. */
export const getAuthStatus = createServerFn({ method: "GET" }).handler(authStatusHandler);
