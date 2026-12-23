import { LEGAL_UPDATED_LABEL } from "@/lib/legal";

export const metadata = {
  title: "Privacy Policy — Elsku",
  description: "What Elsku collects, why, and how to get it removed.",
};

const UPDATED = LEGAL_UPDATED_LABEL;

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-sm leading-relaxed text-zinc-200 bg-[#0b141a] min-h-screen">
      <h1 className="text-2xl font-black mb-1">Privacy Policy</h1>
      <p className="text-xs text-zinc-500 mb-8">Last updated: {UPDATED}</p>

      <p className="mb-6">
        Elsku is a social platform for posts, private chats, communities and a digital store. This
        page explains exactly what we store, why we store it, and how you get it back or deleted.
        It is written to be read, not to be survived.
      </p>

      <h2 className="text-base font-bold mt-8 mb-2">What we collect</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>
          <strong>Account details from Google</strong> — your name, email address and profile photo,
          received only when you sign in with Google. Elsku never sees or stores your Google password.
        </li>
        <li>
          <strong>Content you create</strong> — posts, comments, stories, messages, group and
          community membership, and files you upload.
        </li>
        <li>
          <strong>Activity needed to run the product</strong> — who you follow, who you block, what
          you have read, likes and bookmarks.
        </li>
        <li>
          <strong>Payment records</strong> — amounts, references and status for wallet funding,
          purchases, tips and withdrawals. Card numbers never reach Elsku: payments are processed by
          Flutterwave, our payment provider.
        </li>
        <li>
          <strong>Technical and Cloudflare request data</strong> — a session cookie, an IP address for
          rate limiting and abuse prevention, and a device identifier if you enable push notifications.
          For signed-in telemetry, Elsku stores the complete set of serializable properties Cloudflare
          attaches to the request, when available. Depending on Cloudflare plan and configuration this
          can include approximate IP-derived latitude/longitude, city, region, postal code, timezone,
          network provider/ASN, edge data-centre and timing/protocol details, and bot-management, TLS,
          client-certificate or fingerprint metadata. This is separate from browser GPS; the GPS setting
          controls only the browser's geolocation and its stored coordinates.
        </li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">What we do not do</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>We do not sell your data or share it with advertisers.</li>
        <li>We do not use third-party analytics or advertising trackers.</li>
        <li>
          We do not read your private messages as a matter of course. A moderator can view a message
          only when someone reports it, and every such view is written to an internal audit log.
        </li>
        <li>
          Messages are private to the conversation but <strong>not end-to-end encrypted</strong>. We
          are honest about that rather than claiming otherwise.
        </li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">Who can see what</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>Public posts, stories and profiles are visible to anyone using Elsku.</li>
        <li>Private messages are visible only to members of that conversation.</li>
        <li>
          Full Cloudflare request snapshots are restricted to staff accounts with the admin overview
          permission; they are not shown on public profiles or sent to advertisers.
        </li>
        <li>
          Files you buy from a store are readable only by you (and the seller) — not by anyone who
          happens to have the link.
        </li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">How long we keep it</h2>
      <p>
        Content stays until you delete it or delete your account. The latest per-account telemetry
        snapshot is replaced when a newer one is recorded and is removed when you delete your account.
        Account deletion also removes your posts, messages, stories, uploads and profile. Financial
        records are retained in anonymised form, because the other side of a payment is their record
        too, and tax and dispute handling require it. Those rows no longer identify you.
      </p>

      <h2 className="text-base font-bold mt-8 mb-2">Your controls</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>
          <strong>Export</strong> — download everything we hold about you from Settings → Export
          Data.
        </li>
        <li>
          <strong>Delete</strong> — Settings → Delete Account removes your account and content.
        </li>
        <li>
          <strong>Block and report</strong> — available in every chat and on every post. Blocking
          stops messages in both directions.
        </li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">Children</h2>
      <p>Elsku is not intended for anyone under 13, or under the minimum age in their country.</p>

      <h2 className="text-base font-bold mt-8 mb-2">Changes and contact</h2>
      <p>
        If this policy changes materially we will say so in the app. Questions or requests can be
        sent from the account you are signed in with, or to the contact address published on our
        Google sign-in consent screen.
      </p>

      <p className="mt-10 text-xs text-zinc-500">
        See also: <a className="underline" href="/legal/terms">Terms of Service</a>
      </p>
    </main>
  );
}
