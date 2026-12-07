import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { destroySession, getCurrentUser, logAudit } from "@/lib/auth";
import { deleteAccountCascade } from "@/lib/account-deletion";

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
  let newUsername = user.username;
  let newUsernameUpdatedAt: number | null = null;

  if (body.username !== undefined) {
    const candidate = String(body.username)
      .trim()
      .toLowerCase()
      .replace(/^@/, "")
      .replace(/[^a-z0-9_]/g, "");
    if (candidate !== user.username) {
      if (candidate.length < 3 || candidate.length > 20) {
        return NextResponse.json(
          { error: "Username must be 3–20 characters (letters, numbers, underscores only)." },
          { status: 400 }
        );
      }
      const meta = await db.get<{ username_updated_at?: number }>(
        "SELECT username_updated_at FROM users WHERE id = ?",
        user.id
      );
      const lastChanged = Number(meta?.username_updated_at || 0);
      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      if (lastChanged > 0 && Date.now() - lastChanged < SEVEN_DAYS_MS) {
        const daysLeft = Math.ceil((SEVEN_DAYS_MS - (Date.now() - lastChanged)) / (24 * 60 * 60 * 1000));
        return NextResponse.json(
          { error: `You can change your @username again in ${daysLeft} day${daysLeft > 1 ? "s" : ""}.` },
          { status: 429 }
        );
      }
      const existing = await db.get("SELECT id FROM users WHERE username = ? AND id != ?", candidate, user.id);
      if (existing) {
        const base = candidate.slice(0, 14);
        const candidates = [
          `${base}_${Math.floor(10 + Math.random() * 89)}`,
          `${base}_official`,
          `the_${base}`,
          `${base}_${Math.floor(100 + Math.random() * 899)}`,
          `${base}_ng`,
        ].map((s) => s.slice(0, 20));
        const suggestions: string[] = [];
        for (const s of candidates) {
          const taken = await db.get("SELECT id FROM users WHERE username = ?", s);
          if (!taken) suggestions.push(s);
          if (suggestions.length >= 3) break;
        }
        return NextResponse.json(
          { error: `Username @${candidate} is already taken.`, suggestions },
          { status: 409 }
        );
      }
      newUsername = candidate;
      newUsernameUpdatedAt = Date.now();
    }
  }

  if (newUsernameUpdatedAt !== null) {
    await db.run(
      `UPDATE users
       SET username = ?, username_updated_at = ?, display_name = ?, bio = ?, location = ?, website = ?, avatar_url = ?, cover_url = ?,
           is_private = ?, data_saver = ?, updated_at = ?
       WHERE id = ?`,
      newUsername,
      newUsernameUpdatedAt,
      displayName || newUsername,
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
  } else {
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
  }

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

  // Audit before the row disappears, so the deletion itself is traceable.
  await logAudit(user.id, "user.delete_account", "user", user.id, user.username);

  // D1 doesn't enforce foreign keys by default, so `DELETE FROM users` left
  // posts, messages and media behind and never touched R2. This removes the
  // content, the files, and anonymises the money records that must survive.
  const summary = await deleteAccountCascade(user.id, user.username);

  await logAudit(
    user.id,
    "user.delete_account_completed",
    "user",
    user.id,
    `${summary.mediaObjectsDeleted} media objects, ${summary.mediaObjectsFailed} failures`
  );

  await destroySession();
  return NextResponse.json({
    ok: true,
    deleted: {
      posts: summary.rowsDeleted.posts || 0,
      messages: summary.rowsDeleted.messages || 0,
      media_files: summary.mediaObjectsDeleted,
      media_failures: summary.mediaObjectsFailed,
    },
  });
}
