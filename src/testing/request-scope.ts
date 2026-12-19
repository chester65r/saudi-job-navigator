import { createServerEntry } from "@tanstack/react-start/server";

export type RequestScopeOptions = {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
};

/** Execute a test body inside the same AsyncLocalStorage scope as Start. */
export async function runInRequestScope<T>(
  body: (request: Request) => T | Promise<T>,
  options: RequestScopeOptions = {},
): Promise<T> {
  let completed = false;
  let result: T | undefined;
  let failure: unknown;
  const entry = createServerEntry({
    fetch: async (request) => {
      try {
        result = await body(request);
        completed = true;
      } catch (error) {
        failure = error;
      }
      return new Response(null);
    },
  });
  const response = await entry.fetch(new Request(
    options.url ?? "https://my-app.app-builder-testing.com/__test",
    {
      method: options.method ?? "POST",
      headers: {
        host: "my-app.app-builder-testing.com",
        "sec-fetch-site": "same-origin",
        ...options.headers,
      },
    },
  ), {});
  if (response.status !== 200) {
    throw new Error(`request-scope harness returned HTTP ${response.status}`);
  }
  if (!completed) throw failure;
  return result as T;
}
