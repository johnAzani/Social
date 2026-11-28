import { getDb, newId } from "./db";

type TelegramChannelKind = "log" | "backup" | "media" | "alert";

function getChannelId(kind: TelegramChannelKind): string | undefined {
  switch (kind) {
    case "log":
      return process.env.TELEGRAM_LOG_CHANNEL_ID;
    case "backup":
      return process.env.TELEGRAM_BACKUP_CHANNEL_ID;
    case "media":
      return process.env.TELEGRAM_MEDIA_CHANNEL_ID;
    case "alert":
      return process.env.TELEGRAM_ALERT_CHANNEL_ID;
  }
}

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

/**
 * Sends a non-blocking archive/ops message to a private Telegram channel.
 * Gracefully degrades to a local audit record if Telegram is not configured.
 * Never used for passwords, sessions, or private user DMs.
 */
export async function sendTelegramArchive(kind: TelegramChannelKind, text: string): Promise<{ ok: boolean; status: string; messageId?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = getChannelId(kind);
  const db = getDb();
  const now = Date.now();

  if (!token || !chatId) {
    db.prepare(
      `INSERT INTO backup_records (id, channel, status, telegram_message_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(newId("bkp"), kind, "skipped_unconfigured", "", text.slice(0, 200), now);
    return { ok: true, status: "skipped_unconfigured" };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4000),
        disable_web_page_preview: true,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; result?: { message_id?: number } };
    const messageId = data.result?.message_id ? String(data.result.message_id) : "";
    const status = data.ok ? "sent" : "failed";

    db.prepare(
      `INSERT INTO backup_records (id, channel, status, telegram_message_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(newId("bkp"), kind, status, messageId, text.slice(0, 200), now);

    return { ok: Boolean(data.ok), status, messageId };
  } catch {
    db.prepare(
      `INSERT INTO backup_records (id, channel, status, telegram_message_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(newId("bkp"), kind, "error", "", text.slice(0, 200), now);
    return { ok: false, status: "error" };
  }
}
