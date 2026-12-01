import { NextResponse } from "next/server";
import { getDb, hashPasswordSync, verifyPasswordSync } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const currentPassword = String(body.current_password || "");
  const newPassword = String(body.new_password || "");

  if (newPassword.length < 8) {
    return NextResponse.json({ error: "New password must be at least 8 characters." }, { status: 400 });
  }

  const db = await getDb();
  const row = await db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", user.id);
  if (!row || !verifyPasswordSync(currentPassword, row.password_hash)) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 401 });
  }

  const nextHash = hashPasswordSync(newPassword);
  await db.run("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", nextHash, Date.now(), user.id);
  await logAudit(user.id, "user.change_password", "user", user.id);

  return NextResponse.json({ ok: true });
}
