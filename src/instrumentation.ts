/**
 * Next.js server instrumentation.
 *
 * `onRequestError` fires for every unhandled error thrown while serving a
 * request — including 500s inside route handlers — which is exactly the class of
 * failure that used to vanish into `console.error` on a Worker.
 *
 * The runtime guard is load-bearing. Next.js compiles this file twice (once for
 * the node runtime, once for the edge runtime used by middleware). The logging
 * path reaches `src/lib/db.ts`, which uses `node:crypto`; pulling that into the
 * edge bundle fails the whole build with `UnhandledSchemeError: node:crypto`.
 * `process.env.NEXT_RUNTIME` is inlined at build time, so the edge compilation
 * sees `"edge" === "nodejs"` → false, drops the branch, and never resolves the
 * import. Never move the import outside a runtime guard.
 */
export async function register() {
  // No-op: kept so the module is a valid instrumentation entry point.
}

export async function onRequestError(
  err: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string }
) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const message = err instanceof Error ? err.message : String(err);
    const detail =
      err instanceof Error && err.stack
        ? err.stack.split("\n").slice(0, 4).join("\n")
        : context?.routerKind || "";

    const { logError } = await import("@/lib/error-log");
    await logError({
      source: "server",
      message,
      detail,
      method: request?.method || "",
      path: request?.path || "",
    });
  }
}
