import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getDb, hashPasswordSync, newId } from "@/lib/db";
import { hiResAvatar } from "@/lib/avatar";
import { logEvent } from "@/lib/analytics";
import { hashToken, logAudit, SESSION_COOKIE } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/clientIp";

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const origin = url.origin;

  // Bound the callback itself, before any work: a legitimate sign-in lands
  // here once per sign-in per device, so a per-IP ceiling costs honest users
  // nothing while capping scripted attempts (each plausible-state hit costs a
  // round trip to Google's token endpoint). The limiter fails open on a D1
  // hiccup, so this can never lock anyone out of signing in. Reported in the
  // redirect language the landing page already speaks.
  const cbLimit = await rateLimit(`google-callback:${clientIp(req)}`, 60, 5 * 60_000);
  if (!cbLimit.allowed) {
    return NextResponse.redirect(`${origin}/?auth_error=too_many_attempts`);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret || !code || !state) {
    return NextResponse.redirect(`${origin}/?auth_error=google_failed`);
  }

  const cookieStore = await cookies();
  const expectedState = cookieStore.get("elsku_oauth_state")?.value;

  if (!expectedState || expectedState !== state) {
    return NextResponse.redirect(`${origin}/?auth_error=invalid_state`);
  }
  const isApk = state.endsWith(".apk");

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

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!tokenData.access_token) {
      const reason = tokenData.error_description || tokenData.error || `HTTP ${tokenRes.status}`;
      return NextResponse.redirect(
        `${origin}/?auth_error=${encodeURIComponent(`token_failed: ${reason}`.slice(0, 200))}`
      );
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

    const now = Date.now();
    const cfCountry = (req.headers.get("cf-ipcountry") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
    if (!user) {
      // Derive @username from the user's real display name (not email!), keeping it unique
      const nameSource = (profile.name || "").trim() || email.split("@")[0];
      const baseUsername =
        nameSource
          .toLowerCase()
          .replace(/\s+/g, "_")
          .replace(/[^a-z0-9_]/g, "")
          .replace(/_+/g, "_")
          .replace(/^_|_$/g, "")
          .slice(0, 16) || "user";
      let username = baseUsername;
      const taken = await db.get("SELECT id FROM users WHERE username = ?", username);
      if (taken) {
        username = `${baseUsername.slice(0, 12)}_${Math.floor(100 + Math.random() * 900)}`;
      }

      const id = newId("usr");
      const randomPassHash = hashPasswordSync(crypto.randomBytes(24).toString("hex"));

      await db.run(
        `INSERT INTO users (id, username, email, password_hash, display_name, avatar_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        username,
        email,
        randomPassHash,
        (profile.name || username).slice(0, 50),
        // Google's default rendition is 96px. Stored verbatim that is a soft
        // avatar everywhere and a stamp in the full-screen viewer, so ask the
        // photo URL for the largest square the source actually holds.
        hiResAvatar(profile.picture || "").slice(0, 300),
        now,
        now
      );
      await logAudit(id, "user.register_google", "user", id, username);
      // Funnel step 1 — recorded where the account is created, so it cannot be
      // missed because a redirect beat a client beacon.
      void logEvent(id, "signup_complete");
      user = { id, is_suspended: 0 };
    } else {
      await logAudit(user.id, "user.login_google", "user", user.id);
    }

    // Create session directly in DB and set cookie on redirect response
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const userAgent = (req.headers.get("user-agent") || "").slice(0, 200);
    await db.run(
      `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      newId("ses"),
      user.id,
      tokenHash,
      userAgent,
      now + SESSION_TTL_MS,
      now
    );

    const res = NextResponse.redirect(`${origin}/`);
    res.cookies.delete("elsku_oauth_state");
    res.cookies.set(SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
      secure: origin.startsWith("https://"),
    });

    // APK flow: also issue a single-use exchange code and bounce to the app via deep link.
    // The APK's WebView then trades the code for its own session cookie at /api/auth/google/complete.
    if (isApk) {
      try {
        const code = crypto.randomBytes(32).toString("hex");
        const codeHash = crypto.createHash("sha256").update(code).digest("hex");
        await db.run(
          "INSERT INTO auth_exchanges (code_hash, user_id, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)",
          codeHash,
          user.id,
          now + 10 * 60 * 1000,
          now
        );
        const apkRes = NextResponse.redirect(`elsku://auth/complete?code=${code}`);
        apkRes.cookies.delete("elsku_oauth_state");
        // Chrome's jar gets a session too (useful when the phone browser is used later)
        apkRes.cookies.set(SESSION_COOKIE, rawToken, {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          maxAge: Math.floor(SESSION_TTL_MS / 1000),
          secure: origin.startsWith("https://"),
        });
        return apkRes;
      } catch {
        // If the exchange can't be issued, fall back to the normal web redirect (user stays signed in on web)
        return res;
      }
    }
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "google_error";
    return NextResponse.redirect(`${origin}/?auth_error=${encodeURIComponent(msg.slice(0, 80))}`);
  }
}
