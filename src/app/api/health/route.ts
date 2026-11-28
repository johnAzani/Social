import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET() {
  try {
    const db = getDb();
    const row = db.prepare("SELECT COUNT(*) as users FROM users").get() as { users: number };
    return NextResponse.json({ status: "ok", users: row.users, timestamp: Date.now() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "DB error";
    return NextResponse.json({ status: "error", error: message }, { status: 500 });
  }
}
