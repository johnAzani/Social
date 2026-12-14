import { LEGAL_UPDATED_LABEL } from "@/lib/legal";

export const metadata = {
  title: "Terms of Service — Elsku",
  description: "The rules for using Elsku, and what happens to money in the store.",
};

const UPDATED = LEGAL_UPDATED_LABEL;

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-sm leading-relaxed text-zinc-200 bg-[#0b141a] min-h-screen">
      <h1 className="text-2xl font-black mb-1">Terms of Service</h1>
      <p className="text-xs text-zinc-500 mb-8">Last updated: {UPDATED}</p>

      <p className="mb-6">
        By using Elsku you agree to these terms. They are short because the important parts are about
        money and behaviour, and both are worth reading carefully.
      </p>

      <h2 className="text-base font-bold mt-8 mb-2">Your account</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>You sign in with Google. You are responsible for keeping that Google account secure.</li>
        <li>You must be at least 13 years old, or older if your country requires it.</li>
        <li>One person, one account. Impersonating someone else is not allowed.</li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">Content</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>You own what you post. You give Elsku permission to store and display it to the audience you chose.</li>
        <li>
          You must not post content that is illegal, sexually exploitative of minors, threatening,
          hateful, or that infringes someone else&apos;s rights.
        </li>
        <li>
          We may remove content and suspend accounts that break these rules. Every removal is logged
          internally.
        </li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">The Elsku Store — please read</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>
          <strong>Digital products are delivered instantly and are final.</strong> When you buy, the
          file or link is yours immediately, and you keep access to it permanently.
        </li>
        <li>
          <strong>Sales are not refundable after delivery.</strong> You cannot return a file you have
          received.
        </li>
        <li>
          <strong>We guarantee delivery before charging you.</strong> Elsku verifies that a product
          actually exists and can be handed over before any money leaves your wallet. If a product
          cannot be delivered, you are not charged.
        </li>
        <li>
          <strong>If what was delivered is genuinely broken</strong> — a corrupt file, a dead link —
          report it. Staff can reverse the sale: the money comes back to you, and it comes out of the
          seller&apos;s earnings, not out of Elsku&apos;s pocket.
        </li>
        <li>You may not list a product you do not have the right to sell, or one that does not work.</li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">Wallet and payouts</h2>
      <ul className="list-disc pl-5 space-y-1.5">
        <li>Wallet funding and withdrawals are handled by Flutterwave.</li>
        <li>Elsku keeps a commission on store sales, shown before you list a product.</li>
        <li>Withdrawals may take time to settle with your bank and are subject to Flutterwave&apos;s checks.</li>
        <li>Do not use the wallet to launder money or move funds for someone else.</li>
      </ul>

      <h2 className="text-base font-bold mt-8 mb-2">Elsku Pro</h2>
      <p>
        Elsku Pro is a paid badge that lasts 30 days from purchase and can be extended. It is a
        cosmetic subscription. It is <strong>not</strong> a verification or identity check, and it
        does not imply that we have confirmed who you are.
      </p>

      <h2 className="text-base font-bold mt-8 mb-2">Ending your use</h2>
      <p>
        You can delete your account at any time from Settings; your content is removed with it.
        Financial records are kept in anonymised form. We may suspend accounts that break these
        terms, and we will tell you why.
      </p>

      <h2 className="text-base font-bold mt-8 mb-2">Intellectual property</h2>
      <p>
        Elsku™, the Elsku name and the Elsku mark are trademarks of Azani John Egbune (trading as
        Elsku), Abuja, Nigeria. The software, the mark and the content we create are protected by
        law. You may use the app and share your own content as these terms allow; nothing here
        gives anyone else the right to use the Elsku name or mark for their own product, service
        or promotion. Registration proceedings are in progress; this notice states the claim.
      </p>

      <h2 className="text-base font-bold mt-8 mb-2">Liability</h2>
      <p>
        Elsku is provided &quot;as is&quot;. We work hard to keep it available and safe, but we cannot
        promise uninterrupted service, and we are not responsible for content posted by other users.
        Nothing here limits rights you have under the law where you live.
      </p>

      <p className="mt-10 text-xs text-zinc-500">
        See also: <a className="underline" href="/legal/privacy">Privacy Policy</a>
      </p>
    </main>
  );
}
