import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { PUBLIC_ORIGIN } from "@/lib/brand";

const SITE_URL = PUBLIC_ORIGIN;

interface PostRow {
  id: string;
  content: string;
  media_url: string | null;
  media_mime: string | null;
  media_type: string | null;
  created_at: number;
  community_id: string | null;
  community_visibility?: string;
  community_name: string | null;
  community_avatar: string | null;
  author_username: string;
  author_name: string;
  author_avatar: string | null;
  author_is_private: number;
  author_is_suspended: number;
  slides?: { position: number; media_url: string; mime: string; width: number; height: number }[];
}

/**
 * Search engines may index a post only when it is genuinely public: no
 * community, author not private, author not suspended. The sitemap lists the
 * same set; this gate catches URLs crawlers reach by link anyway. Everyone
 * else gets a meta robots noindex — still shareable, still renderable, just
 * never served to strangers by Google.
 */
function isIndexable(post: PostRow): boolean {
  return !post.community_id && !post.author_is_private && !post.author_is_suspended;
}

// Posts are hard-deleted in this schema (DELETE FROM posts), so there is no
// is_deleted flag to filter on — a row that exists is a live post.
async function getPostById(id: string): Promise<PostRow | null> {
  const db = await getDb();
  const row = await db.get<PostRow>(
    `SELECT p.id, p.content, p.media_url, p.media_mime, p.created_at, p.community_id,
            COALESCE(p.community_visibility, 'public') as community_visibility,
            c.name as community_name, c.avatar_url as community_avatar,
            u.username as author_username, u.display_name as author_name, u.avatar_url as author_avatar,
            u.is_private as author_is_private, u.is_suspended as author_is_suspended
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     WHERE p.id = ?
       -- This page is the public share/crawler surface: there is no signed-in
       -- author here to make an exception for, so a flagged post does not
       -- exist on it at all. Member-only Circle content is never rendered on
       -- the anonymous share page, even when a signed-in Circle member has a
       -- separate client API link to it.
       AND COALESCE(p.flagged_at, 0) = 0
       AND COALESCE(p.circle_hidden_at, 0) = 0
       AND (p.community_id IS NULL OR EXISTS (
         SELECT 1 FROM communities c
         WHERE c.id = p.community_id AND COALESCE(c.archived_at, 0) = 0
           AND (
             COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public'
             OR (COALESCE(c.visibility, 'public') = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public')
           )
       ))`,
    id
  );
  if (!row) return null;
  // The share page is server-rendered for people and crawlers who never run
  // our JS: a carousel here is pure CSS scroll-snap, no client required.
  const slides = await db
    .all<{ position: number; media_url: string; mime: string; width: number; height: number }>(
      "SELECT position, media_url, mime, width, height FROM post_media WHERE post_id = ? ORDER BY position",
      id
    )
    .catch(() => []);
  // The schema stores media_mime (e.g. "video/mp4"); the render layer below
  // speaks media_type ("video" | anything else). Translate at the boundary.
  // The earlier query selected a phantom p.media_type column; keeping this
  // mapping at the DB boundary prevents that failure from masquerading as a
  // missing post.
  return {
    ...row,
    slides: slides || [],
    media_type: row.media_mime?.startsWith("video/") ? "video" : row.media_mime ? "image" : null,
  };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const post = await getPostById(id);

  if (!post) {
    return {
      title: "Post on Elsku",
      description: "Join the conversation on Elsku — your voice, your circle, zero noise.",
      robots: { index: false, follow: false },
    };
  }

  const indexable = isIndexable(post);

  const title = post.community_id
    ? `${post.community_name || "Circle"} on Elsku`
    : `${post.author_name} (@${post.author_username}) on Elsku`;
  const description = (post.content || "View this post on Elsku").replace(/\s+/g, " ").trim().slice(0, 160);
  const rawImg =
    post.media_url && post.media_type !== "video"
      ? post.media_url.startsWith("http")
        ? post.media_url
        : `${SITE_URL}${post.media_url}`
      : `${SITE_URL}/icons/icon-512.png`;

  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}/post/${post.id}` },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      title,
      description,
      url: `${SITE_URL}/post/${post.id}`,
      siteName: "Elsku",
      type: "article",
      images: [{ url: rawImg, alt: title }],
    },
    twitter: {
      card: post.media_url && post.media_type !== "video" ? "summary_large_image" : "summary",
      title,
      description,
      images: [rawImg],
    },
  };
}

export default async function PublicPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const post = await getPostById(id);
  if (!post) notFound();
  const identityName = post.community_id ? post.community_name || "Circle" : post.author_name;
  const identityAvatar = post.community_id ? post.community_avatar : post.author_avatar;

  return (
    <div className="min-h-screen bg-[#0b141a] text-[#e9edef] flex flex-col">
      <header className="sticky top-0 z-20 bg-[#111b21] border-b border-[#222e35]">
        <div className="max-w-xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 font-black text-base">
            <img src="/icons/icon-192.png" alt="" aria-hidden="true" className="w-7 h-7 rounded-lg" />
            <span>Elsku</span>
          </Link>
          <Link
            href="/"
            className="px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
          >
            Open Elsku App
          </Link>
        </div>
      </header>

      <main className="max-w-xl mx-auto w-full px-4 py-6 flex-1">
        <article className="rounded-2xl bg-[#111b21] border border-[#222e35] p-5 space-y-4">
            <div className="flex items-center gap-3">
              <img
                src={
                  identityAvatar ||
                  `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(identityName)}`
                }
                alt={identityName}
                className="w-11 h-11 rounded-full object-cover bg-zinc-800"
              />
              <div className="min-w-0">
                <div className="font-bold text-sm truncate">{identityName}</div>
                <div className="text-xs text-zinc-400 truncate">
                  {post.community_id ? "Circle post" : `@${post.author_username}`}
                </div>
              </div>
            </div>

            {post.content && (
              <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">{post.content}</p>
            )}

            {post.media_url &&
              (post.slides && post.slides.length > 1 ? (
                <div className="rounded-xl overflow-hidden bg-black">
                  <div className="flex overflow-x-auto snap-x snap-mandatory" aria-label={`Photo carousel, ${post.slides.length} photos`}>
                    {post.slides.map((sl, i) => (
                      <img
                        key={`${sl.media_url}-${i}`}
                        src={sl.media_url}
                        alt={`Post attachment ${i + 1} of ${post.slides!.length}`}
                        className="snap-center shrink-0 w-full max-h-[520px] object-contain"
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl overflow-hidden bg-black">
                  {post.media_type === "video" ? (
                    <video src={post.media_url} controls playsInline className="w-full max-h-[480px] object-contain" />
                  ) : (
                    <img src={post.media_url} alt="Post attachment" className="w-full max-h-[520px] object-cover" />
                  )}
                </div>
              ))}

            <div className="pt-3 border-t border-[#222e35] flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-400">Shared from Elsku</span>
              <Link
                href="/"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Reply &amp; Like on Elsku →
              </Link>
            </div>
        </article>
        {isIndexable(post) && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "SocialMediaPosting",
                headline: (post.content || "Post on Elsku").replace(/\s+/g, " ").trim().slice(0, 110),
                text: post.content || undefined,
                url: `${SITE_URL}/post/${post.id}`,
                datePublished: new Date(post.created_at).toISOString(),
                dateCreated: new Date(post.created_at).toISOString(),
                author: {
                  "@type": "Person",
                  name: post.author_name,
                  alternateName: `@${post.author_username}`,
                },
                publisher: {
                  "@type": "Organization",
                  name: "Elsku",
                  url: SITE_URL,
                  logo: {
                    "@type": "ImageObject",
                    url: `${SITE_URL}/icons/icon-512.png`,
                  },
                },
                ...(post.media_url && post.media_type !== "video"
                  ? {
                      image: post.media_url.startsWith("http")
                        ? post.media_url
                        : `${SITE_URL}${post.media_url}`,
                    }
                  : {}),
              }),
            }}
          />
        )}
      </main>
    </div>
  );
}
