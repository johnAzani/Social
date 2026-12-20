// Test double for @opennextjs/cloudflare, installed by tests/db-init.mjs via
// registerHooks BEFORE db.ts loads. The suite drives the D1 branch of getDb
// without a Workers runtime: __TEST_CF_BINDINGS__ is the env the stub hands
// back (an object), or nothing (local branch), per phase.
export async function getCloudflareContext() {
  return { env: globalThis.__TEST_CF_BINDINGS__ || {} };
}
