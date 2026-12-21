export interface StoryMediaLayout {
  /** Horizontal translation from the canvas center, as a percentage of canvas width. */
  media_x: number;
  /** Vertical translation from the canvas center, as a percentage of canvas height. */
  media_y: number;
  /** Multiplier applied to photo/video media's fit-to-canvas size. */
  media_scale: number;
}

export const DEFAULT_STORY_MEDIA_LAYOUT: Readonly<StoryMediaLayout> = Object.freeze({
  media_x: 0,
  media_y: 0,
  media_scale: 1,
});

export const STORY_MEDIA_OFFSET_MAX = 200;
export const STORY_MEDIA_SCALE_MIN = 0.25;
export const STORY_MEDIA_SCALE_MAX = 4;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Validate a saved photo/video transform. Offsets are deliberately measured
 * from the centered fit position so a drag follows the finger 1:1 at every zoom level.
 * The composer additionally clamps them to the media's visible bounds; these
 * wider API bounds keep malformed requests from becoming unbounded CSS.
 */
export function normalizeStoryMediaLayout(
  input: unknown,
  fallback: Partial<StoryMediaLayout> = DEFAULT_STORY_MEDIA_LAYOUT
): StoryMediaLayout | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const pick = (key: keyof StoryMediaLayout, base: number, min: number, max: number) => {
    const safeBase = Number.isFinite(base) ? clamp(base, min, max) : DEFAULT_STORY_MEDIA_LAYOUT[key];
    if (!Object.prototype.hasOwnProperty.call(record, key) || record[key] === undefined) return safeBase;
    const value = record[key];
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    return clamp(value, min, max);
  };

  const media_x = pick("media_x", fallback.media_x ?? DEFAULT_STORY_MEDIA_LAYOUT.media_x, -STORY_MEDIA_OFFSET_MAX, STORY_MEDIA_OFFSET_MAX);
  const media_y = pick("media_y", fallback.media_y ?? DEFAULT_STORY_MEDIA_LAYOUT.media_y, -STORY_MEDIA_OFFSET_MAX, STORY_MEDIA_OFFSET_MAX);
  const media_scale = pick(
    "media_scale",
    fallback.media_scale ?? DEFAULT_STORY_MEDIA_LAYOUT.media_scale,
    STORY_MEDIA_SCALE_MIN,
    STORY_MEDIA_SCALE_MAX
  );
  if (media_x === null || media_y === null || media_scale === null) return null;
  return { media_x, media_y, media_scale };
}
