import { getRequest } from "@tanstack/react-start/server";

/** A privileged server function was invoked without an inbound request. */
export class MissingRequestContextError extends Error {
  readonly status = 403;

  constructor(options?: ErrorOptions) {
    super("Forbidden: inbound request context is required", options);
    this.name = "MissingRequestContextError";
  }
}

const MISSING_START_EVENT_MESSAGE =
  "No StartEvent found in AsyncLocalStorage.";

/** Only the framework's missing-event error means that scope is absent. */
export function isMissingRequestScopeError(error: unknown): boolean {
  return error instanceof Error &&
    error.message.startsWith(MISSING_START_EVENT_MESSAGE);
}

/**
 * Return null only when TanStack reports that no request scope exists.
 * The installed getRequest() throws outside scope; it is not nullable.
 * Unexpected framework errors must remain visible rather than becoming a
 * misleading (and potentially fail-open) missing-request result.
 */
export function tryGetRequestContext(): Request | null {
  try {
    return getRequest();
  } catch (error) {
    if (isMissingRequestScopeError(error)) return null;
    throw error;
  }
}

/** Fail closed when a security check has no request to validate. */
export function requireRequestContext(): Request {
  try {
    return getRequest();
  } catch (error) {
    if (!isMissingRequestScopeError(error)) throw error;
    throw new MissingRequestContextError({ cause: error });
  }
}
