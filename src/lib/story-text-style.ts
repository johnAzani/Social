export const DEFAULT_STORY_TEXT_COLOR = "#ffffff";
export const DEFAULT_STORY_TEXT_BACKGROUND_COLOR = "#000000";
export const DEFAULT_STORY_TEXT_FONT = "classic" as const;

export const STORY_TEXT_BACKGROUND_COLOR_SWATCHES = [
  { label: "Black", value: "#000000" },
  { label: "Charcoal", value: "#343a40" },
  { label: "White", value: "#ffffff" },
  { label: "Orange", value: "#ea580c" },
  { label: "Pink", value: "#db2777" },
  { label: "Purple", value: "#7c3aed" },
  { label: "Blue", value: "#2563eb" },
  { label: "Green", value: "#15803d" },
] as const;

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

// These names are the visible status-editor styles. Existing stored values are
// retained where possible: classic becomes Editor, serif becomes Poster, and
// cursive becomes Signature, so older stories and clients keep their look.
export const STORY_TEXT_FONT_OPTIONS = [
  { value: "cursive", label: "Signature", family: "cursive" },
  {
    value: "classic",
    label: "Editor",
    family: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  { value: "serif", label: "Poster", family: "Georgia, 'Times New Roman', serif" },
  {
    value: "bubble",
    label: "Bubble",
    family: "'Arial Rounded MT Bold', 'Trebuchet MS', system-ui, sans-serif",
  },
  { value: "deco", label: "Deco", family: "Impact, 'Arial Black', sans-serif" },
  { value: "typewriter", label: "Typewriter", family: "'Courier New', Courier, monospace" },
] as const;

export type StoryTextFont = (typeof STORY_TEXT_FONT_OPTIONS)[number]["value"];

const STORY_TEXT_FONT_VALUES = new Set<string>(STORY_TEXT_FONT_OPTIONS.map(({ value }) => value));

export const STORY_TEXT_ALIGNMENTS = ["left", "center", "right"] as const;
export type StoryTextAlignment = (typeof STORY_TEXT_ALIGNMENTS)[number];

export type StoryTextFormat = {
  italic: boolean;
  outline: boolean;
  alignment: StoryTextAlignment;
  background: boolean;
  glow: boolean;
};

export const DEFAULT_STORY_TEXT_FORMAT: StoryTextFormat = {
  italic: false,
  outline: false,
  alignment: "center",
  background: false,
  glow: false,
};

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

/** API and D1 use 0/1 for these switches; the browser uses booleans. */
export function normalizeStoryTextFlag(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 0 || value === 1) return value === 1;
  return null;
}

export function normalizeStoryTextAlignment(value: unknown): StoryTextAlignment | null {
  if (typeof value !== "string" || !STORY_TEXT_ALIGNMENTS.includes(value as StoryTextAlignment)) return null;
  return value as StoryTextAlignment;
}

/**
 * Normalize the formatting controls read from a story row or accepted by the
 * POST/PATCH routes. Missing values keep the legacy appearance; present but
 * malformed values are rejected instead of reaching inline CSS or SQLite.
 */
export function normalizeStoryTextFormat(value: unknown): StoryTextFormat | null {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (value !== undefined && value !== null && (typeof value !== "object" || Array.isArray(value))) return null;

  const italic = source.text_italic === undefined
    ? DEFAULT_STORY_TEXT_FORMAT.italic
    : normalizeStoryTextFlag(source.text_italic);
  const outline = source.text_outline === undefined
    ? DEFAULT_STORY_TEXT_FORMAT.outline
    : normalizeStoryTextFlag(source.text_outline);
  const alignment = source.text_align === undefined
    ? DEFAULT_STORY_TEXT_FORMAT.alignment
    : normalizeStoryTextAlignment(source.text_align);
  const background = source.text_background === undefined
    ? DEFAULT_STORY_TEXT_FORMAT.background
    : normalizeStoryTextFlag(source.text_background);
  const glow = source.text_glow === undefined
    ? DEFAULT_STORY_TEXT_FORMAT.glow
    : normalizeStoryTextFlag(source.text_glow);

  if (italic === null || outline === null || alignment === null || background === null || glow === null) return null;
  return { italic, outline, alignment, background, glow };
}

/** Inline typography shared by the editor preview and published status viewer. */
export function getStoryTextFormatStyles(
  format: StoryTextFormat,
  textColor: string,
  mediaOverlay = false,
  textBackgroundColor = DEFAULT_STORY_TEXT_BACKGROUND_COLOR
) {
  const shadows = [
    ...(mediaOverlay ? ["0 2px 8px rgba(0,0,0,.95)"] : []),
    ...(format.glow ? [`0 0 14px ${textColor}`] : []),
  ];
  const backgroundColor = normalizeStoryTextColor(textBackgroundColor) ?? DEFAULT_STORY_TEXT_BACKGROUND_COLOR;
  const backgroundRgb = [
    Number.parseInt(backgroundColor.slice(1, 3), 16),
    Number.parseInt(backgroundColor.slice(3, 5), 16),
    Number.parseInt(backgroundColor.slice(5, 7), 16),
  ];
  return {
    textAlign: format.alignment,
    fontStyle: format.italic ? "italic" : "normal",
    backgroundColor: format.background ? `rgba(${backgroundRgb.join(",")},.68)` : undefined,
    borderRadius: format.background ? "0.45em" : undefined,
    padding: format.background ? "0.16em 0.42em" : undefined,
    WebkitTextStroke: format.outline ? "1px rgba(0,0,0,.95)" : undefined,
    textShadow: shadows.length ? shadows.join(", ") : undefined,
  };
}
