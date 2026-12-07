import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { currentPolicyVersion } from "@/lib/legal";

export async function GET() {
  const user = await getCurrentUser();
  return NextResponse.json({ user, policy_version: currentPolicyVersion() });
}
