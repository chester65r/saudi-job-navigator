import { createFileRoute } from "@tanstack/react-router";
import { dispatchAuthRequest } from "@/lib/auth/handler.server";

async function handleAuth({ request }: { request: Request }): Promise<Response> {
  return (await dispatchAuthRequest(request)) ?? new Response("Not Found", { status: 404 });
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: handleAuth,
      HEAD: handleAuth,
      POST: handleAuth,
      PUT: handleAuth,
      PATCH: handleAuth,
      DELETE: handleAuth,
      OPTIONS: handleAuth,
    },
  },
});
