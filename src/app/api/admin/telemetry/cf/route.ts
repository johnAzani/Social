import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/lib/staff";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;
type CfSnapshotRow = {
  user_id: string;
  username: string;
  display_name: string;
  cf_properties_json: string;
  updated_at: number;
};

function parseProperties(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { _parseError: "Stored request.cf data was not valid JSON" };
  }
}

/**
 * Admin-only, paged view of the complete latest request.cf snapshot per user.
 * Kept out of /api/admin/overview so the high-detail network/security data is
 * fetched only when an authorized admin opens the dedicated panel.
 */
export async function GET(req: Request) {
  const { user, res } = await requirePermission("overview.view");
  if (res || !user) return res;

  const rawPage = Number(new URL(req.url).searchParams.get("page") || 0);
  const page = Math.min(100_000, Math.max(0, Number.isFinite(rawPage) ? Math.floor(rawPage) : 0));
  const offset = page * PAGE_SIZE;
  const db = await getDb();
  const total = Number(
    (await db.get<{ count: number }>("SELECT COUNT(*) as count FROM user_telemetry t JOIN users u ON u.id = t.user_id"))?.count || 0
  );
  const rows = await db.all<CfSnapshotRow>(
    `SELECT t.user_id, u.username, u.display_name, t.cf_properties_json, t.updated_at
     FROM user_telemetry t
     JOIN users u ON u.id = t.user_id
     ORDER BY t.updated_at DESC, t.user_id ASC
     LIMIT ? OFFSET ?`,
    PAGE_SIZE,
    offset
  );

  return NextResponse.json(
    {
      page,
      page_size: PAGE_SIZE,
      total,
      rows: rows.map((row) => ({
        user_id: row.user_id,
        username: row.username,
        display_name: row.display_name,
        updated_at: Number(row.updated_at || 0),
        properties: parseProperties(row.cf_properties_json),
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
