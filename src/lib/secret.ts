/**
 * Parse a JSON secret that was pasted into a dashboard by hand.
 * Tolerates: leading/trailing whitespace, wrapping quotes/backticks,
 * smart quotes, and real newlines/tabs (invalid inside JSON strings).
 */
export function parseSecretJson<T = Record<string, unknown>>(raw: string): T | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const unwrapped = trimmed.replace(/^["'`]+|["'`]+$/g, "");
  const straight = trimmed.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const attempts = [
    trimmed,
    trimmed.replace(/[\r\n\t]+/g, " "),
    unwrapped,
    unwrapped.replace(/[\r\n\t]+/g, " "),
    straight,
    straight.replace(/[\r\n\t]+/g, " "),
  ];
  for (const a of attempts) {
    try {
      return JSON.parse(a) as T;
    } catch {
      // try next normalization
    }
  }
  return null;
}
