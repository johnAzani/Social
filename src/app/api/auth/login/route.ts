import { NextResponse } from "next/server";

/**
 * Password sign-in is closed. Accounts exist only through "Continue with
 * Google" (/api/auth/google/callback), which proves the email address. There is
 * no password anywhere in Elsku — Google holds that credential. Keeping this
 * endpoint alive would preserve a second, unverified way into accounts.
 */
export async function POST() {
  return NextResponse.json(
    { error: "Sign-in is handled by Google. Use “Continue with Google”." },
    { status: 410 }
  );
}
