import {
  createContext,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Navigate } from "@tanstack/react-router";
import {
  AUTH_ORIGIN_BLOCKED_MESSAGE,
  authEnabled,
  authOriginAllowed,
  signIn,
  signOut,
} from "./client";
import { hasGateSessionMarker } from "./gate-session-marker";
import { resolveAuthConfiguration, resolveSignInGateState } from "./sign-in-gate";
import { useCurrentUser, useCurrentUserState } from "./use-current-user";
import { useT } from "../i18n";
import { useAuthStatusState } from "./auth-status-context";
import type { GrokProvider } from "./providers";

type AuthConfiguration = {
  loading: boolean;
  configured: boolean;
  devFallbackBlocked: boolean;
  authOriginAllowed: boolean;
  statusError: boolean;
  providers: readonly GrokProvider[];
};

const AuthConfigurationContext = createContext<AuthConfiguration>({
  loading: true,
  configured: false,
  devFallbackBlocked: false,
  authOriginAllowed,
  statusError: false,
  providers: [],
});

const subscribeToNothing = () => () => {};
const noGateSessionOnServer = () => false;

/**
 * Auth state components — plain wrappers around `useCurrentUserState()`.
 *
 * With auth on, visitors are signed out until they authenticate on an eligible
 * origin. The shared dev user appears only when auth is explicitly disabled and
 * the origin permits the local fallback; shared path origins always stay signed out.
 * While the session is still resolving, gates that care about signed-out state
 * render nothing so there's no signed-out flash on hard reload.
 */

/** Where `RedirectToSignIn` sends signed-out visitors. Create this route. */
export const SIGN_IN_PATH = "/login";

/** Render children only when a user is present (real session, or the disabled-auth dev user). */
export function SignedIn({ children }: { children: ReactNode }) {
  const { user } = useCurrentUserState();
  return user ? <>{children}</> : null;
}

/**
 * Render children only once we KNOW the visitor is signed out (`isPending` has
 * cleared and there is no user). Hidden while the session is still loading.
 */
export function SignedOut({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  if (isPending || user) return null;
  return <>{children}</>;
}

/**
 * Client-side redirect to the sign-in route (TanStack `<Navigate>` — NOT a full
 * `window.location` reload). A hard navigation re-bootstraps the SPA and re-runs
 * session loading, which feels like a second "Loading…" on /login.
 *
 * Guard routes by waiting out `isPending` first (see `use-current-user`), then
 * render this.
 */
export function RedirectToSignIn({ to = SIGN_IN_PATH }: { to?: string }) {
  return <Navigate to={to} />;
}

function AuthNotice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl items-center px-6">
      <section className="w-full border border-border bg-surface p-6" role="alert">
        <h1 className="text-2xl font-medium">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-muted">{children}</p>
      </section>
    </main>
  );
}

export function SignInGate({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const t = useT();
  const { user, isPending } = useCurrentUserState();
  const authStatus = useAuthStatusState();
  let configuration: AuthConfiguration;
  if (authStatus.loading) {
    configuration = {
      loading: true,
      configured: false,
      devFallbackBlocked: false,
      authOriginAllowed,
      statusError: false,
      providers: [],
    };
  } else if (!authOriginAllowed) {
    configuration = {
      loading: false,
      configured: false,
      devFallbackBlocked: false,
      authOriginAllowed: false,
      statusError: false,
      providers: [],
    };
  } else if (authStatus.error || !authStatus.status) {
    configuration = {
      loading: false,
      configured: false,
      devFallbackBlocked: false,
      authOriginAllowed: false,
      statusError: true,
      providers: [],
    };
  } else {
    const resolved = resolveAuthConfiguration(authStatus.status);
    const originAllowed = authOriginAllowed && resolved.authOriginAllowed;
    configuration = {
      loading: false,
      ...resolved,
      authOriginAllowed: originAllowed,
      statusError: false,
      providers: originAllowed ? authStatus.status.providers : [],
    };
  }

  const state = resolveSignInGateState({ isPending, hasUser: user !== null });
  let content: ReactNode = null;
  if (!configuration.loading && state !== "pending") {
    if (configuration.statusError) {
      content = (
        <AuthNotice title={t("Sign-in status is unavailable")}>
          {t("The server could not verify this origin. Reload to try again; protected data and the development identity remain unavailable.")}
        </AuthNotice>
      );
    } else if (!configuration.authOriginAllowed) {
      content = <AuthNotice title={t("Sign-in is unavailable here")}>{AUTH_ORIGIN_BLOCKED_MESSAGE}</AuthNotice>;
    } else if (
      configuration.devFallbackBlocked ||
      (authEnabled && !configuration.configured && !user)
    ) {
      content = (
        <AuthNotice title={configuration.devFallbackBlocked
          ? t("Sign-in is required for this deployment")
          : t("Sign-in is not configured")}>
          {t("Configure Google or Grok OAuth and a database on the server. The shared development identity is available only when auth is explicitly disabled and no real database is configured; protected data never falls back to that identity in a deployment.")}
        </AuthNotice>
      );
    } else if (state === "signed_in") {
      content = children;
    } else {
      content = fallback ?? <SignInButtons />;
    }
  }
  return (
    <AuthConfigurationContext.Provider value={configuration}>
      {content}
    </AuthConfigurationContext.Provider>
  );
}

export function SignInButtons() {
  const { providers, authOriginAllowed: originAllowed } = useContext(AuthConfigurationContext);
  const t = useT();
  const [pendingProvider, setPendingProvider] = useState<string | null>(null);
  const [error, setError] = useState("");
  if (!originAllowed) return null;
  return (
    <div className="flex w-full max-w-sm flex-col gap-2">
      {providers.map((p) => (
        <button
          key={p.providerId}
          type="button"
          disabled={pendingProvider !== null}
          onClick={() => {
            setError("");
            setPendingProvider(p.providerId);
            void signIn(p.providerId, { callbackURL: "/" }).catch((reason: unknown) => {
              setError(reason instanceof Error ? reason.message : t("Sign-in failed"));
              setPendingProvider(null);
            });
          }}
          className="w-full cursor-pointer rounded-md border border-neutral-300 px-4 py-2 hover:bg-neutral-100 disabled:cursor-wait disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          {pendingProvider === p.providerId ? t("Opening sign-in…") : t("Continue with {name}", { name: p.label })}
        </button>
      ))}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Minimal signed-in identity chip + sign-out. Restyle freely (see the
 * `design-ui` skill). Sign-out is only shown when auth is enabled (the
 * disabled-auth dev user has nothing to sign out of) and the session is not
 * gate-materialized — behind the gate the next request signs the viewer
 * straight back in, so a sign-out control there is a broken loop.
 */
export function UserButton() {
  const t = useT();
  const user = useCurrentUser();
  // Sign-out can take a moment (and can fail when deployed), so the control
  // shows it is working and cannot be fired twice.
  const [signingOut, setSigningOut] = useState(false);
  const gateSession = useSyncExternalStore(
    subscribeToNothing,
    hasGateSessionMarker,
    noGateSessionOnServer,
  );
  if (!user) return null;
  const label = user.displayName ?? user.primaryEmail ?? "Account";
  return (
    <div className="flex items-center gap-2">
      {user.profileImageUrl ? (
        <img
          src={user.profileImageUrl}
          alt=""
          className="h-8 w-8 rounded-full object-cover"
        />
      ) : (
        <span className="grid h-8 w-8 place-items-center rounded-full bg-black/10 text-sm font-medium dark:bg-white/20">
          {label.charAt(0).toUpperCase()}
        </span>
      )}
      <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">{label}</span>
      {authEnabled && !gateSession && (
        <button
          type="button"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true);
            // Success navigates away; on failure re-enable so it can be retried.
            void signOut().catch(() => setSigningOut(false));
          }}
          className="cursor-pointer text-sm underline-offset-4 opacity-70 hover:underline disabled:cursor-wait disabled:no-underline"
        >
          {signingOut ? t("Signing out…") : t("Sign out")}
        </button>
      )}
    </div>
  );
}
