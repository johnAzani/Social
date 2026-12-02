import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDb, hashPasswordSync, newId } from "@/lib/db";
import { createSession, logAudit, SESSION_COOKIE } from "@/lib/auth";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const origin = url.origin;

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || !code || !state) {
    return NextResponse.redirect(`${origin}/?auth_error=google_failed`);
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get("kora_oauth_state")?.value;
  cookieStore.delete("kora_oauth_state");

  if (!expectedState || expectedState !== state) {
    return NextResponse.redirect(`${origin}/?auth_error=invalid_state`);
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return NextResponse.redirect(`${origin}/?auth_error=token_failed`);
    }

    const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = (await profileRes.json()) as {
      email?: string;
      name?: string;
      picture?: string;
    };

    if (!profile.email) {
      return NextResponse.redirect(`${origin}/?auth_error=no_email`);
    }

    const email = profile.email.toLowerCase();
    const db = await getDb();
    let user = await db.get<{ id: string; is_suspended: number }>(
      "SELECT id, is_suspended FROM users WHERE email = ?",
      email
    );

    if (user?.is_suspended) {
      return NextResponse.redirect(`${origin}/?auth_error=suspended`);
    }

    if (!user) {
      const baseUsername = email
        .split("@")[0]
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "")
        .slice(0, 16) || "user";
      let username = baseUsername;
      const taken = await db.get("SELECT id FROM users WHERE username = ?", username);
      if (taken) {
        username = `${baseUsername}_${crypto.randomBytes(2).toString("hex")}`;
      }

      const id = newId("usr");
      const now = Date.now();
      const randomPassHash = hashPasswordSync(crypto.randomBytes(24).toString("hex"));

      await db.run(
        `INSERT INTO users (id, username, email, password_hash, display_name, avatar_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        username,
        email,
        randomPassHash,
        (profile.name || username).slice(0, 50),
        (profile.picture || "").slice(0, 300),
        now,
        now
      );
      await logAudit(id, "user.register_google", "user", id, username);
      user = { id, is_suspended: 0 };
    } else {
      await logAudit(user.id, "user.login_google", "user", user.id);
    }

    const rawToken = await createSession(user.id, req.headers.get("user-agent") || "");
    const res = NextResponse.redirect(`${origin}/`);
    res.cookies.delete("kora_oauth_state");
    res.cookies.set(SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 14,
      secure: origin.startsWith("https://"),
    });
    return res;
  } catch {
    return NextResponse.redirect(`${origin}/?auth_error=google_error`);
  }
}
