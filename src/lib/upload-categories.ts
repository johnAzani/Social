// Shared definitions for the granular media-upload switches.
// Two independent axes, both enforced by /api/media/upload:
//   - type axis   (known from the file's MIME kind):    upload_images_enabled / upload_videos_enabled / upload_audio_enabled
//   - surface axis (declared by the client as `purpose`): upload_posts_enabled / upload_stories_enabled /
//                                                         upload_avatars_enabled / upload_covers_enabled /
//                                                         upload_chat_enabled / upload_voice_enabled /
//                                                         upload_ads_enabled
// An upload is allowed only when the master switch AND its type switch AND its surface switch
// are all enabled (platform-wide flag AND per-user flag).

export const UPLOAD_TYPE_CATEGORIES = [
  { key: "upload_images_enabled", purpose: null, label: "Photos", hint: "JPEG, PNG, WebP, GIF" },
  { key: "upload_videos_enabled", purpose: null, label: "Videos", hint: "MP4, WebM (up to 25MB)" },
  { key: "upload_audio_enabled", purpose: null, label: "Audio files", hint: "MP3, WAV, OGG, WebM — also blocks voice notes" },
] as const;

export const UPLOAD_SURFACE_CATEGORIES = [
  { key: "upload_posts_enabled", purpose: "post", label: "Posts", hint: "Media attached while composing a post" },
  { key: "upload_stories_enabled", purpose: "story", label: "Stories", hint: "Photos/videos added to stories" },
  { key: "upload_avatars_enabled", purpose: "avatar", label: "Avatars", hint: "Profile photos" },
  { key: "upload_covers_enabled", purpose: "cover", label: "Covers", hint: "Profile cover images" },
  { key: "upload_chat_enabled", purpose: "chat", label: "Chat attachments", hint: "Photos/videos/files sent in chats" },
  { key: "upload_voice_enabled", purpose: "voice", label: "Voice notes", hint: "Recorded voice in posts & chats" },
  { key: "upload_store_enabled", purpose: "store", label: "Digital products", hint: "Files sold through your Elsku Store (PDF, ZIP, EPUB, media)" },
  { key: "upload_ads_enabled", purpose: "ad", label: "Ad creatives", hint: "Video, audio or image uploaded to run as an ad — capped at 30 seconds" },
] as const;

export const UPLOAD_CATEGORIES = [...UPLOAD_TYPE_CATEGORIES, ...UPLOAD_SURFACE_CATEGORIES] as const;

export type UploadCategoryKey = (typeof UPLOAD_CATEGORIES)[number]["key"];

export const UPLOAD_CATEGORY_KEYS: readonly string[] = UPLOAD_CATEGORIES.map((c) => c.key);

export const UPLOAD_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  UPLOAD_CATEGORIES.map((c) => [c.key, c.label])
);

/** Map a file's MIME-derived kind to its type-axis setting key. */
export function uploadKeyForKind(kind: "image" | "video" | "audio" | "file"): UploadCategoryKey | null {
  if (kind === "image") return "upload_images_enabled";
  if (kind === "video") return "upload_videos_enabled";
  if (kind === "audio") return "upload_audio_enabled";
  return null; // file deliverables are gated by the purpose=store surface switch only
}

/** Map a client-declared `purpose` to its surface-axis setting key, or null if unknown/absent. */
export function uploadKeyForPurpose(purpose: string): UploadCategoryKey | null {
  for (const c of UPLOAD_SURFACE_CATEGORIES) {
    if (c.purpose === purpose) return c.key;
  }
  return null;
}

export const UPLOAD_PURPOSES: readonly string[] = UPLOAD_SURFACE_CATEGORIES.map((c) => c.purpose as string);
