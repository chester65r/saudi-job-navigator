import { dispatchAuthRequest } from "../../src/lib/auth/handler.server";

interface AuthEvent {
  req: Request;
}

/** Handle root and path-mounted Better Auth endpoints before SPA rendering. */
export default async function authMiddleware(
  event: AuthEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  const response = await dispatchAuthRequest(event.req);
  return response ?? next();
}
