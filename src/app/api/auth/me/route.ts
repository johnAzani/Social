import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { currentPolicyVersion } from "@/lib/legal";
import { effectivePermissions, presetById } from "@/lib/staff";

export async function GET() {
  const user = await getCurrentUser();
  const policy_version = currentPolicyVersion();
  if (!user) return NextResponse.json({ user: null, policy_version });

  // One primary-key lookup on a tiny table, and only for non-owners. This is the
  // hottest endpoint in the app, so it is deliberately a single read against the
  // one source of truth: denormalising the answer onto the users row would be
  // faster and would let a stale flag silently grant or revoke access.
  const permissions = await effectivePermissions(user);
  const isOwner = user.role === "admin";
  const db = await getDb();
  const row = isOwner
    ? undefined
    : await db.get<{ preset: string; note: string; granted_at: number }>(
        "SELECT preset, note, granted_at FROM staff_access WHERE user_id = ?",
        user.id
      );
  const preset = presetById(row?.preset || "");

  return NextResponse.json({
    user,
    policy_version,
    // null for everybody who is neither an owner nor granted staff access, so the
    // client has one obvious test for "may this person see the console".
    staff:
      isOwner || permissions.size > 0
        ? {
            is_owner: isOwner,
            preset: row?.preset || (isOwner ? "owner" : ""),
            preset_label: isOwner ? "Owner" : preset?.label || "Custom",
            preset_summary: isOwner ? "Full access to every area of the console." : preset?.summary || "",
            note: row?.note || "",
            granted_at: Number(row?.granted_at || 0),
            permissions: [...permissions],
          }
        : null,
  });
}
