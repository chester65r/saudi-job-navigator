import { createServerFn } from "@tanstack/react-start";
import { GROK_PROVIDERS, type GrokProvider } from "./providers";

const GOOGLE_PROVIDER: GrokProvider = {
  providerId: "google",
  idp: "google",
  label: "Google",
};

/** Public, non-sensitive setup state; never returns credentials or session data. */
export const getAuthStatus = createServerFn({ method: "GET" }).handler(async () => {
  const [
    { authConfigured, grokOAuthEnabled, standaloneGoogleEnabled },
    { getRequest },
    { allowedAuthRequestOrigin },
  ] = await Promise.all([
    import("./server"),
    import("@tanstack/react-start/server"),
    import("./request-host.server"),
  ]);
  const request = getRequest();
  // This endpoint is intentionally public, so it must not advertise OAuth or a
  // development fallback on an origin where auth is forbidden.
  const authOriginAllowed = !request || allowedAuthRequestOrigin(request) !== null;
  const providers: GrokProvider[] = !authOriginAllowed
    ? []
    : grokOAuthEnabled
      ? [...GROK_PROVIDERS]
      : standaloneGoogleEnabled
        ? [GOOGLE_PROVIDER]
        : [];
  const explicitlyDisabled = process.env.VITE_AUTH_ENABLED?.trim() === "false";
  return {
    configured: authOriginAllowed && authConfigured,
    providers,
    explicitlyDisabled,
    devFallbackAllowed:
      authOriginAllowed && explicitlyDisabled && !process.env.DATABASE_URL?.trim(),
    authOriginAllowed,
  };
});
