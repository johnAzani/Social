export interface User {
  id: string;
  username: string;
  email?: string;
  display_name: string;
  bio: string;
  location: string;
  website: string;
  /** Private ad-targeting demographics — never rendered publicly. */
  gender?: string;
  birth_date?: string;
  personalized_ads?: number;
  /** Browser-GPS consent: 0 off (default), 1 on. Re-checked server-side. */
  share_precise_location?: number;
  ad_consent_at?: number;
  ad_consent_version?: string;
  billing_currency?: string;
  business_name?: string;
  tax_id?: string;
  billing_country?: string;
  kyb_status?: string;
  kyb_business?: string;
  kyb_registration?: string;
  kyb_submitted_at?: number;
  ads_on_my_content?: number;
  ad_blocked_categories?: string;
  /** Validated external links shown on the profile (stored as JSON). */
  social_links?: { url: string; label: string }[];
  avatar_url: string;
  cover_url: string;
  role: "user" | "moderator" | "admin";
  is_verified: number;
  /** Paid Pro badge expiry (ms); 0 = not Pro. */
  pro_until?: number;
  /** Terms+privacy version this account accepted ("" = never). */
  policy_accepted_version?: string;
  policy_accepted_at?: number;
  is_private: number;
  require_group_approval?: number;
  tips_enabled?: number;
  data_saver: number;
  created_at: number;
}

/**
 * What the signed-in person may do in the admin console, as resolved by the
 * server (src/lib/staff.ts). `null` means no console access at all. The client
 * uses it to render only what is permitted; the API enforces the same list, so a
 * tampered client gains nothing.
 */
export interface StaffAccess {
  is_owner: boolean;
  preset: string;
  preset_label: string;
  preset_summary: string;
  note: string;
  granted_at: number;
  permissions: string[];
}

export interface Profile extends User {
  followers_count: number;
  following_count: number;
  posts_count: number;
  is_following: boolean;
  is_blocked: boolean;
  /** A private account has been asked and has not answered yet. */
  follow_requested?: boolean;
}

export interface PollOption {
  id: string;
  label: string;
  position: number;
  votes: number;
}

export interface Poll {
  id: string;
  question: string;
  expires_at: number;
  options: PollOption[];
  my_vote: string | null;
  total_votes: number;
}

/** One slide of a post's carousel: the ledger row, client-shaped. */
export interface PostSlideView {
  position: number;
  url: string;
  mime: string;
  width: number;
  height: number;
  bg_color: string;
  lqip: string;
}

export interface Post {
  id: string;
  author_id: string;
  author_username: string;
  author_name: string;
  author_avatar: string;
  author_verified: number;
  community_id: string | null;
  community_name: string | null;
  community_slug: string | null;
  community_avatar?: string | null;
  community_visibility?: "public" | "members";
  content: string;
  post_type: string;
  media_url: string;
  media_mime: string;
  media_alt: string;
  media_width?: number;
  media_height?: number;
  /** The photo's dominant colour, measured at upload: the placeholder palette. */
  media_bg_color?: string;
  /** A ~1 KB blurred thumbnail of the photo, shown until it decodes. */
  media_lqip?: string;
  /** People-days that watched this post's video: one row per viewer per day. */
  video_views?: number;
  /** Carousel slides, in the author's order. Always present from the feed:
   *  a pre-carousel post is a one-slide carousel, never a special case. */
  media?: PostSlideView[];
  created_at: number;
  /**
   * When a moderator flagged this post, or 0/absent when nobody has. The server
   * only ever sends a flagged post to its author, and only on their own
   * profile, so a truthy value here means "this is yours and you have a week".
   */
  flagged_at?: number;
  /** The moderator's reason, quoted back to the author in the notice. */
  flag_reason?: string;
  like_count: number;
  comment_count: number;
  latest_comment?: string | null;
  latest_comment_username?: string | null;
  latest_comment_name?: string | null;
  repost_count: number;
  liked: boolean;
  reposted: boolean;
  bookmarked: boolean;
  /** Tip jar attached to a Circle post by its owner, in cents (0/absent = none). */
  tip_amount_cents?: number;
  is_pinned?: number;
  pinned_at?: number;
  can_pin?: boolean;
  can_interact?: boolean;
  community_join_policy?: string;
  /** Whose repost surfaced this card in the viewer's feed (null for originals). */
  repost_by_name?: string | null;
  /**
   * Why the For You feed ranked this post up here — plain words, always derived
   * from real signals (follow, past interaction, tag affinity, community,
   * velocity, measured engagement rate, or a reserved discovery slot). Only
   * present on the ranked feed.
   */
  why?: string;
  /**
   * Set when this row occupies one of the feed's reserved discovery slots: a
   * creator under the reach floor, somebody the reader does not follow and has
   * never been shown. It is a separate retrieval with guaranteed slots rather
   * than a score bonus, so the flag is the only way to tell the two sources
   * apart — and the row carries no numeric `score`, because a low-scoring row in
   * the keyset cursor's page would drag the walk backwards.
   */
  discovery?: number;
  /**
   * Set when the author paid to boost this post and the boost is live for THIS
   * viewer (unexpired, and matching its own targeting). Paid placement is
   * disclosed placement: without the label a boosted post outranking organic
   * ones in Trending is an ad presenting itself as a recommendation.
   */
  promoted?: number;
  repost_by_username?: string | null;
  repost_at?: number | null;
  /** When the viewer saved this post (bookmarks tab only). */
  bookmarked_at?: number | null;
  recent_likers?: string[];
  is_following_author: boolean;
  poll: Poll | null;
  is_ad?: number;
  ad_campaign_id?: string | null;
}

export interface Comment {
  id: string;
  post_id: string;
  author_id: string;
  parent_id?: string | null;
  /** Idempotency key the author sent it with; the sheet matches its queued rows against it. */
  client_id?: string | null;
  author_username: string;
  author_name: string;
  author_avatar: string;
  author_verified: number;
  content: string;
  created_at: number;
  edited_at?: number;
  like_count?: number;
  liked_by_me?: number;
}

export interface Story {
  id: string;
  author_id: string;
  author_username: string;
  author_name: string;
  author_avatar: string;
  content: string;
  /** Optional text placed over photo/video media; content remains its caption. */
  overlay_text?: string;
  media_url: string;
  media_mime: string;
  bg_color: string;
  /** Reserved viewer geometry, inherited from the asset at upload. */
  media_width?: number;
  media_height?: number;
  /** A ~1 KB blurred thumbnail, so the viewer previews the status on open. */
  media_lqip?: string;
  /** 'all' for every follower, 'close' for the author's close-friends list only. */
  audience?: string;
  /** Text-only placement or media-overlay geometry, as canvas percentages plus size. */
  text_x?: number;
  text_y?: number;
  text_scale?: number;
  /** Saved typography and angle for canvas text or media overlays; captions remain unchanged. */
  text_color?: string;
  text_font?: string;
  text_italic?: number;
  text_outline?: number;
  text_align?: string;
  text_background?: number;
  text_background_color?: string;
  text_glow?: number;
  text_rotation?: number;
  /** Photo/video translation from canvas center and fit-size multiplier. */
  media_x?: number;
  media_y?: number;
  media_scale?: number;
  media_rotation?: number;
  view_count: number;
  expires_at: number;
  created_at: number;
}

export interface Community {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  rules: string;
  avatar_url?: string;
  cover_url?: string;
  owner_id: string;
  member_count: number;
  post_count: number;
  is_member: boolean;
  visibility?: "public" | "private" | "hybrid";
  join_policy?: "open" | "approval" | "invite";
  member_role?: string;
  pending_request?: string;
  pending_invite?: string;
  archived_at?: number;
}

export interface Conversation {
  id: string;
  is_group?: number;
  title?: string;
  member_count?: number;
  unread_count?: number;
  /** Per-member chat-list controls, persisted on conversation_members. */
  is_pinned?: number;
  is_muted?: number;
  is_archived?: number;
  is_favorite?: number;
  is_hidden?: number;
  only_admins_send?: number;
  i_am_admin?: number;
  peer_id: string;
  peer_username: string;
  peer_name: string;
  peer_avatar: string;
  peer_last_seen?: number;
  /** Server-computed presence: 1 when the direct peer's heartbeat is fresh. */
  peer_online?: number;
  /** Online OTHER members in a group (the reader is never counted). */
  others_online?: number;
  /** Live typers, as "Name:mode,Name:mode" — the list row's typing indicator. */
  typing_names?: string | null;
  store_id?: string;
  store_handle?: string | null;
  store_name?: string | null;
  last_message: string | null;
  last_message_mime?: string | null;
  last_message_at: number | null;
  /** Whether the message heading the row is mine, and whether it has been read. */
  last_message_mine?: number;
  last_message_read?: number;
  last_message_delivered?: number;
  /** Duration of the previewed media, for the (0:01) beside a voice note. */
  last_message_duration_ms?: number | null;
  /** The peer has a live status I have not seen: ring their face in the list. */
  peer_status_unviewed?: number;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_username: string;
  sender_name: string;
  sender_avatar?: string;
  sender_is_admin?: number;
  sender_is_owner?: number;
  content: string;
  media_url: string;
  media_mime?: string;
  /** Reserved bubble geometry + wash, inherited from the asset at send time. */
  media_width?: number;
  media_height?: number;
  media_bg_color?: string;
  /** A ~1 KB blurred thumbnail, shown in the bubble until the photo decodes. */
  media_lqip?: string;
  reply_to_id?: string | null;
  reply_to_content?: string | null;
  reply_to_sender?: string | null;
  reactions?: string;
  is_deleted?: number;
  deleted_for_everyone?: number;
  view_once?: number;
  view_once_opened_at?: number;
  is_forwarded?: number;
  /** WhatsApp-style centred system event ("~ Name joined using a group link."). */
  is_system?: number;
  system_type?: string;
  /** >0 when the sender edited this message; chat shows an "edited" label. */
  edited_at?: number;
  /** Admin-only audit trail (before → after); never sent to regular members. */
  edits?: Array<{ content_before: string; content_after: string; created_at: number }>;
  pinned_at?: number;
  pinned_by?: string;
  created_at: number;
  status?: "sent" | "delivered" | "read";
  /** Group read receipts: how many of the eligible members have opened the
      chat past this message. `seen_of` excludes the sender and anyone who
      joined after the message was sent. Rendered only in group chats. */
  seen_by?: number;
  seen_of?: number;
}

export interface NotificationItem {
  id: string;
  type: string;
  entity_id: string;
  message: string;
  is_read: number;
  created_at: number;
  actor_username?: string | null;
  actor_name?: string | null;
  actor_avatar?: string | null;
  actor_verified?: number;
  actor_is_followed?: number;
  /**
   * The picture that belongs with this bell row — the first image of the post it
   * is about, when the row is about a post and the post has one. It exists so the
   * alert the client raises for an open app wears the same photo the server push
   * wears for a closed one: two surfaces, one notification. Null for a video
   * post (a video URL is not a picture) and for anything whose media is gated
   * (see push-visuals.ts).
   */
  entity_image?: string | null;
  /**
   * `pending` only for notices that ask a question — a follow request or a group
   * invitation. `answered` once the person has accepted or declined, or the asker
   * withdrew, and the Activity list stops offering the two buttons on it. Kept on the
   * row (rather than inferred from the request tables) so a stale list cannot offer an
   * answer to something already settled.
   */
  request_status?: string;
}
