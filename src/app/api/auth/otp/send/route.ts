import { NextResponse } from "next/server";
import { normalizePhone } from "@/lib/db";

import { issueOtp } from "@/lib/otp";
import { rateLimit } from "@/lib/rate-limit";

export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for") || "local";
    const otpLimit = await rateLimit(`otp:${ip}`, 5, 300_000);
    if (!otpLimit.allowed) {
      return NextResponse.json(
        { error: "Too many OTP requests. Please wait a few minutes.", retry_after: otpLimit.retryAfterSeconds },
        { status: 429, headers: { "Retry-After": String(otpLimit.retryAfterSeconds) } }
      );
    }

    const body = await req.json();
    const channel: "phone" | "email" = body.channel === "email" ? "email" : "phone";
    const rawTarget = String(body.target || "").trim();

    let target = "";
    if (channel === "phone") {
      target = normalizePhone(rawTarget);
      if (!target) {
        return NextResponse.json({ error: "Enter a valid phone number (e.g. 08012345678 or +234...)." }, { status: 400 });
      }
    } else {
      target = rawTarget.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
        return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
      }
    }

    const result = await issueOtp(target, channel);
    return NextResponse.json({
      ok: true,
      target,
      provider: result.provider,
      ...(result.dev_code ? { dev_code: result.dev_code } : {}),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to send OTP";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
