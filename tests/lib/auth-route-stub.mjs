// Test double for @/lib/auth, scoped by tests/db-init.mjs to the video-report
// route's own import only. The route's GET never calls it; the stub exists so
// the suite can import the real handler without next/headers in bare node.
export async function getCurrentUser() { return null; }
