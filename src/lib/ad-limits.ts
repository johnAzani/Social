/**
 * Ad creative limits that the server and the ad form both need to agree on.
 *
 * Deliberately tiny and dependency-free. ElskuApp imports it to tell an
 * advertiser the cap *before* they upload, and a client component must not drag
 * the policy engine — or the container parsers behind it — into the browser
 * bundle just to read a number.
 *
 * These are compiled-in constants like every other ad limit on the platform
 * (FREQ_CAP_PER_DAY, MIN_CPV_CENTS, MAX_VARIANTS, REWARD_*): changing one is a
 * code change that ships with review, not a runtime toggle. The console shows
 * them read-only under "Platform rules in force".
 *
 * Why 30 seconds: LEAN asks for units that are light and do not take over
 * somebody else's content. Thirty seconds is the longest standard pre-roll, the
 * standard audio/radio spot length, and it also fits the in-feed, story and
 * rewarded slots — so one number per media type is enough to state and to
 * remember. Images have no length.
 */
export const MAX_AD_VIDEO_SECONDS = 30;
export const MAX_AD_AUDIO_SECONDS = 30;

/** The cap for a creative type, or null when that type has no length (images). */
export function maxAdSecondsFor(creativeType: string): number | null {
  if (creativeType === "video") return MAX_AD_VIDEO_SECONDS;
  if (creativeType === "audio") return MAX_AD_AUDIO_SECONDS;
  return null;
}

/** "30s max" — the short form used beside an upload control. */
export function adLimitLabel(creativeType: string): string {
  const max = maxAdSecondsFor(creativeType);
  return max === null ? "" : `${max}s max`;
}
