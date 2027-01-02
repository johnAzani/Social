import { getDb, newId } from "./db";

/**
 * WhatsApp-style system messages ("~ Name joined using a group link.").
 *
 * A system message is a `messages` row with `is_system = 1`. It is rendered as a
 * centred pill in the chat — never as a bubble — and it carries no reactions,
 * replies, pins, or read ticks. `sender_id` is the actor the event is about
 * (the joiner, the leaver, the admin who renamed…), so the UI can show "You"
 * for your own events. `content` is the full sentence with display names
 * already substituted, so older clients and the conversation-list preview
 * render correctly without knowing `system_type`.
 *
 * System messages never trigger push/in-app notifications and never count
 * towards the unread badge — they are inserted directly here, never through
 * POST /api/conversations/[id]/messages.
 */
export type SystemMessageType =
  | "created"
  | "joined_link"
  | "joined"
  | "added"
  | "left"
  | "removed"
  | "renamed"
  | "description_changed"
  | "only_admins_on"
  | "only_admins_off"
  | "made_admin"
  | "removed_admin"
  | "invite_created"
  | "invite_reset"
  | "invite_revoked";

type Db = Awaited<ReturnType<typeof getDb>>;

export async function insertSystemMessage(
  db: Db,
  conversationId: string,
  actorId: string,
  systemType: SystemMessageType,
  content: string
): Promise<void> {
  const text = String(content || "").trim().slice(0, 500);
  if (!text || !actorId) return;
  const stamp = Date.now();
  await db.run(
    `INSERT INTO messages (id, conversation_id, sender_id, content, media_url, media_mime, reactions, is_deleted, is_forwarded, view_once, is_system, system_type, created_at, updated_at)
     VALUES (?, ?, ?, ?, '', '', '{}', 0, 0, 0, 1, ?, ?, ?)`,
    newId("msg"),
    conversationId,
    actorId,
    text,
    systemType,
    stamp,
    stamp
  );
  await db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", Date.now(), conversationId);
}

/** Display name for system-message sentences; falls back to username, then "Someone". */
export function actorName(user: { display_name?: string; username?: string } | null | undefined): string {
  const name = String(user?.display_name || "").trim();
  if (name) return name;
  const uname = String(user?.username || "").trim();
  return uname || "Someone";
}
