import { createServerFn } from "@tanstack/react-start";
import { GROK_PROVIDERS, type GrokProvider } from "./providers";

const GOOGLE_PROVIDER: GrokProvider = {
  providerId: "google",
  idp: "google",
  label: "Google",
};

/** Public, non-sensitive setup state; never returns credentials or session data. */
export const getAuthStatus = createServerFn({ method: "GET" }).handler(async () => {
  const { authConfigured, grokOAuthEnabled, standaloneGoogleEnabled } = await import("./server");
  const providers: GrokProvider[] = grokOAuthEnabled
    ? [...GROK_PROVIDERS]
    : standaloneGoogleEnabled
      ? [GOOGLE_PROVIDER]
      : [];
  const explicitlyDisabled = process.env.VITE_AUTH_ENABLED?.trim() === "false";
  return {
    configured: authConfigured,
    providers,
    explicitlyDisabled,
    devFallbackAllowed: explicitlyDisabled && !process.env.DATABASE_URL?.trim(),
  };
});
