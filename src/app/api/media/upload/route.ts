import { NextResponse } from "next/server";
import { checkRateLimit, getCurrentUser } from "@/lib/auth";
import { saveUploadedMedia } from "@/lib/media";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!checkRateLimit(`upload:${user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Upload rate limit reached. Try again in a minute." }, { status: 429 });
  }

  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file field" }, { status: 400 });
    }

    const asset = await saveUploadedMedia(user.id, file);
    return NextResponse.json({ asset }, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
