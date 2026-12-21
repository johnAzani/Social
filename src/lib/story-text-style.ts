export const DEFAULT_STORY_TEXT_COLOR = "#ffffff";
export const DEFAULT_STORY_TEXT_FONT = "classic" as const;

export const STORY_TEXT_COLOR_SWATCHES = [
  { label: "White", value: "#ffffff" },
  { label: "Yellow", value: "#ffd43b" },
  { label: "Orange", value: "#ff922b" },
  { label: "Pink", value: "#ff6b9d" },
  { label: "Red", value: "#ff6b6b" },
  { label: "Purple", value: "#b197fc" },
  { label: "Blue", value: "#74c0fc" },
  { label: "Green", value: "#69db7c" },
] as const;

export const STORY_TEXT_FONT_OPTIONS = [
  {
    value: "classic",
    label: "Classic",
    family: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  { value: "serif", label: "Serif", family: "Georgia, 'Times New Roman', serif" },
  { value: "typewriter", label: "Typewriter", family: "'Courier New', Courier, monospace" },
  { value: "cursive", label: "Cursive", family: "cursive" },
] as const;

export type StoryTextFont = (typeof STORY_TEXT_FONT_OPTIONS)[number]["value"];

const STORY_TEXT_FONT_VALUES = new Set<string>(STORY_TEXT_FONT_OPTIONS.map(({ value }) => value));

/** Accept only a CSS hex color, including custom colors from input[type=color]. */
export function normalizeStoryTextColor(value: unknown): string | null {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return null;
  return value.toLowerCase();
}

/** Font names are an allowlist; arbitrary CSS never reaches the viewer. */
export function normalizeStoryTextFont(value: unknown): StoryTextFont | null {
  if (typeof value !== "string" || !STORY_TEXT_FONT_VALUES.has(value)) return null;
  return value as StoryTextFont;
}

export function getStoryTextFontFamily(value: unknown): string {
  const font = normalizeStoryTextFont(value) ?? DEFAULT_STORY_TEXT_FONT;
  return STORY_TEXT_FONT_OPTIONS.find((option) => option.value === font)!.family;
}
