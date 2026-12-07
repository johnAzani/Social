import { NextResponse } from "next/server";

/**
 * Public sign-up is closed: accounts are created by "Continue with Google"
 * (/api/auth/google/callback), which proves the email address. Keeping an
 * unreachable email/password sign-up would leave a second, unverified way in.
 */
export async function POST() {
  return NextResponse.json(
    { error: "Sign-up is handled by Google. Use “Continue with Google”." },
    { status: 410 }
  );
}
