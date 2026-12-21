export interface StoryTextLayout {
  /** Horizontal anchor, as a percentage of the status canvas. */
  text_x: number;
  /** Vertical anchor, as a percentage of the status canvas. */
  text_y: number;
  /** Multiplier applied to the base status-text size. */
  text_scale: number;
}

export const DEFAULT_STORY_TEXT_LAYOUT: Readonly<StoryTextLayout> = Object.freeze({
  text_x: 50,
  text_y: 50,
  text_scale: 1,
});

export const STORY_TEXT_SCALE_MIN = 0.5;
export const STORY_TEXT_SCALE_MAX = 3;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Validate the serialized layout at the API boundary. The same saved text
 * geometry positions text-only statuses and optional photo/video overlays.
 * Missing fields inherit the supplied layout (or the centered default); finite
 * numbers are bounded so a malformed client cannot paint outside the scale.
 */
export function normalizeStoryTextLayout(
  input: unknown,
  fallback: Partial<StoryTextLayout> = DEFAULT_STORY_TEXT_LAYOUT
): StoryTextLayout | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const pick = (key: keyof StoryTextLayout, base: number, min: number, max: number) => {
    const safeBase = Number.isFinite(base) ? clamp(base, min, max) : DEFAULT_STORY_TEXT_LAYOUT[key];
    if (!Object.prototype.hasOwnProperty.call(record, key) || record[key] === undefined) return safeBase;
    const value = record[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return clamp(value, min, max);
  };

  const text_x = pick("text_x", fallback.text_x ?? DEFAULT_STORY_TEXT_LAYOUT.text_x, 0, 100);
  const text_y = pick("text_y", fallback.text_y ?? DEFAULT_STORY_TEXT_LAYOUT.text_y, 0, 100);
  const text_scale = pick(
    "text_scale",
    fallback.text_scale ?? DEFAULT_STORY_TEXT_LAYOUT.text_scale,
    STORY_TEXT_SCALE_MIN,
    STORY_TEXT_SCALE_MAX
  );
  if (text_x === null || text_y === null || text_scale === null) return null;
  return { text_x, text_y, text_scale };
}
