import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDb } from "@/lib/db";
import { SESSION_COOKIE, getCurrentUser, hashToken } from "@/lib/auth";

/**
 * Signed-in devices.
 *
 * Sessions already exist — `createSession` writes a row per sign-in with a user agent
 * and a 14-day expiry — but nothing could ever read them. Users were told to "log out
 * on other devices" with no way to do it: log out only ever deleted the current row.
 *
 * Safety properties, in order of importance:
 *
 *  1. **Never return the token hash.** It is the session's identity in the database;
 *     handing it back (even hashed) would turn a read into a credential leak.
 *  2. **The current session is identified by comparison, not by a client claim.** The
 *     client cannot say "this is me" — it is derived from the cookie it arrived with.
 *  3. **Revoking "all others" keeps the device the request came from**, so a user can
 *     never lock themselves out from Settings by mistake.
 */
export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value || "";
  const currentHash = raw ? hashToken(raw) : "";

  const db = await getDb();
  const rows = await db.all<{
    id: string;
    token_hash: string;
    user_agent: string;
    created_at: number;
    expires_at: number;
  }>(
    `SELECT id, token_hash, COALESCE(user_agent, '') as user_agent, created_at, expires_at
     FROM sessions
     WHERE user_id = ? AND expires_at > ?
     ORDER BY created_at DESC
     LIMIT 50`,
    me.id,
    Date.now()
  );

  return NextResponse.json({
    sessions: rows.map((r) => ({
      id: r.id,
      user_agent: r.user_agent,
      created_at: r.created_at,
      expires_at: r.expires_at,
      current: Boolean(currentHash) && r.token_hash === currentHash,
    })),
  });
}

/**
 * Revoke sessions.
 *
 * Body: `{ id }` for one device, or `{ all: true }` for every device except this one.
 * Deletes are scoped to `user_id = me` in the `WHERE`, so a guessed session id from
 * another account deletes nothing rather than being refused — the guess learns nothing.
 */
export async function DELETE(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { id?: string; all?: boolean };
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value || "";
  const currentHash = raw ? hashToken(raw) : "";

  const db = await getDb();

  if (body.all) {
    const res = await db.run(
      "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
      me.id,
      currentHash
    );
    return NextResponse.json({ revoked: Number(res?.changes || 0) });
  }

  const id = String(body.id || "").trim();
  if (!id) return NextResponse.json({ error: "Session id required" }, { status: 400 });

  const target = await db.get<{ token_hash: string }>(
    "SELECT token_hash FROM sessions WHERE id = ? AND user_id = ?",
    id,
    me.id
  );
  if (!target) return NextResponse.json({ error: "Session not found" }, { status: 404 });
  if (target.token_hash === currentHash) {
    return NextResponse.json({ error: "That is this device — use Log out instead." }, { status: 400 });
  }

  const res = await db.run("DELETE FROM sessions WHERE id = ? AND user_id = ?", id, me.id);
  return NextResponse.json({ revoked: Number(res?.changes || 0) });
}
