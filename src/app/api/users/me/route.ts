import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { destroySession, getCurrentUser, logAudit } from "@/lib/auth";

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const displayName = body.display_name !== undefined ? String(body.display_name).trim().slice(0, 50) : user.display_name;
  const bio = body.bio !== undefined ? String(body.bio).trim().slice(0, 280) : user.bio;
  const location = body.location !== undefined ? String(body.location).trim().slice(0, 80) : user.location;
  const website = body.website !== undefined ? String(body.website).trim().slice(0, 150) : user.website;
  const avatarUrl = body.avatar_url !== undefined ? String(body.avatar_url).trim().slice(0, 300) : user.avatar_url;
  const coverUrl = body.cover_url !== undefined ? String(body.cover_url).trim().slice(0, 300) : user.cover_url;
  const isPrivate = body.is_private !== undefined ? (body.is_private ? 1 : 0) : user.is_private;
  const dataSaver = body.data_saver !== undefined ? (body.data_saver ? 1 : 0) : user.data_saver;

  const db = await getDb();
  await db.run(
    `UPDATE users
     SET display_name = ?, bio = ?, location = ?, website = ?, avatar_url = ?, cover_url = ?,
         is_private = ?, data_saver = ?, updated_at = ?
     WHERE id = ?`,
    displayName || user.username,
    bio,
    location,
    website,
    avatarUrl,
    coverUrl,
    isPrivate,
    dataSaver,
    Date.now(),
    user.id
  );

  const updated = await db.get(
    `SELECT id, username, email, display_name, bio, location, website, avatar_url, cover_url,
            role, is_verified, is_private, data_saver, created_at
     FROM users WHERE id = ?`,
    user.id
  );

  return NextResponse.json({ user: updated });
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  await logAudit(user.id, "user.delete_account", "user", user.id, user.username);
  await db.run("DELETE FROM users WHERE id = ?", user.id);
  await destroySession();
  return NextResponse.json({ ok: true });
}
