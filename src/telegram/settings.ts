/** The Telegram surface's settings, from core's environment (core.env). Off unless both required ones are set. */

export interface TelegramSettings {
  token: string;
  /** The one Telegram user id served; everyone else is ignored. */
  allowedUserId: number;
  /** Optional Bot API base URL override. */
  apiUrl?: string;
}

export function readTelegramSettings(env: NodeJS.ProcessEnv = process.env): TelegramSettings | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  const id = Number(env.TELEGRAM_ALLOWED_USER_ID?.trim());
  if (token === '' || !Number.isSafeInteger(id) || id <= 0) return null;
  const apiUrl = env.TELEGRAM_API_URL?.trim();
  return { token, allowedUserId: id, ...(apiUrl ? { apiUrl } : {}) };
}
