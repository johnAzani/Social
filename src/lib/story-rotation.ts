export const DEFAULT_STORY_ROTATION = 0;
export const STORY_ROTATION_MIN = -180;
export const STORY_ROTATION_MAX = 180;

/** Validate one saved rotation angle; omitted values preserve the old upright default. */
export function normalizeStoryRotation(value: unknown): number | null {
  if (value === undefined) return DEFAULT_STORY_ROTATION;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const bounded = Math.max(STORY_ROTATION_MIN, Math.min(STORY_ROTATION_MAX, value));
  return Object.is(bounded, -0) ? 0 : bounded;
}

/** Return the signed shortest turn from one finger-pair angle to the next. */
export function shortestStoryRotationDelta(previous: number, next: number): number {
  if (!Number.isFinite(previous) || !Number.isFinite(next)) return 0;
  const delta = ((next - previous + 540) % 360) - 180;
  return Object.is(delta, -0) ? 0 : delta;
}

/** Wrap a touch-gesture turn around the full circle while keeping storage bounded. */
export function addStoryRotation(current: number, delta: number): number {
  const angle = normalizeStoryRotation(current) ?? DEFAULT_STORY_ROTATION;
  const step = Number.isFinite(delta) ? delta : 0;
  const wrapped = ((angle + step + 180) % 360 + 360) % 360 - 180;
  return Object.is(wrapped, -0) ? 0 : wrapped;
}
