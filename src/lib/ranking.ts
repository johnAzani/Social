/**
 * Elsku Transparent Feed Ranking Algorithm (Zero AI API Cost)
 * Combines freshness decay, engagement diversity (comments & reposts > likes),
 * and follow affinity without pay-to-win or opaque black-box scoring.
 */
export interface RankablePost {
  created_at: number;
  like_count: number;
  comment_count: number;
  repost_count: number;
  is_following_author: number;
  post_type: string;
}

export function computeFeedScore(post: RankablePost, now = Date.now()): number {
  const ageHours = Math.max(0.1, (now - post.created_at) / 3600000);
  // Gravity decay: newer posts stay fresh, older posts gracefully decay
  const freshness = 1 / Math.pow(ageHours + 2, 1.35);

  // Engagement diversity: discussions (comments) and shares (reposts) outweigh passive likes
  const engagement =
    Math.log1p(post.like_count) * 1.0 +
    Math.log1p(post.comment_count) * 2.2 +
    Math.log1p(post.repost_count) * 1.8;

  // Affinity boost for followed creators
  const followBoost = post.is_following_author ? 1.45 : 1.0;

  // Slight boost for rich interactive formats (polls, media)
  const formatBoost = post.post_type === "poll" || post.post_type === "short" ? 1.15 : 1.0;

  return (1 + engagement) * freshness * followBoost * formatBoost;
}
