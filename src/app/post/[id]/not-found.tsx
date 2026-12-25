import Link from "next/link";

export default function PostNotFound() {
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
        <div className="rounded-2xl bg-[#111b21] border border-[#222e35] p-8 text-center space-y-3">
          <h1 className="text-base font-bold">Post not found</h1>
          <p className="text-xs text-zinc-400">This post may have been deleted or the link is invalid.</p>
          <Link href="/" className="inline-block px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold">
            Go to Elsku Feed
          </Link>
        </div>
      </main>
    </div>
  );
}
