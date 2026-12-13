/**
 * The theme, decided before the first paint.
 *
 * The bug this exists for: refresh a page on a phone whose OS is dark and the app
 * visibly started light and *then* turned dark. Nothing was broken in the runtime
 * theme logic — `settings-prefs.ts` reads the choice and `ElskuApp` applies it in an
 * effect — but an effect runs after React hydrates, and the server has to render
 * something before that. `layout.tsx` rendered `bg-[#0b141a]` on `<body>`, `ElskuApp`
 * rendered a `bg-zinc-50` frame on top of it, and the first render's default is
 * `system → light`. So every load painted a light frame, then corrected it.
 *
 * The fix has to be a decision the *browser* makes, because only the browser knows
 * both the stored choice and the OS preference. Hence one small inline script, placed
 * in `<head>` before anything paints, that:
 *
 *   1. reads `elsku_theme` (the same key `settings-prefs.ts` writes — one key, one
 *      meaning; this file does not invent a second one),
 *   2. resolves `light` / `dark` / `system` exactly as `resolveDark()` does, and
 *   3. records the answer on `<html>` as both `data-elsku-theme` and an explicit
 *      `color-scheme`, so the browser paints its own chrome (scrollbars, overscroll
 *      area, form widgets) correctly too.
 *
 * It does **not** set a background on `<html>`, and that is a correction rather than an
 * omission: an opaque `html` background cancels the propagation of `body`'s dark surface
 * to the canvas (CSS 2.1 §14.2), which is how an earlier version of this fix turned a
 * dark phone white. The first frame is made dark by `color-scheme` and by the
 * `prefers-color-scheme` rule in `globals.css` instead — neither of which paints over the
 * canvas.
 *
 * The app frame is then streamed *without* a colour class and picks one up from those
 * attributes in `globals.css`. That is the whole point: the server does not need to
 * know the theme, and the frame is never painted twice.
 *
 * Failure modes considered:
 *
 *  - **No stored value.** `undefined` is not `"light"`. `system` is the documented
 *    default for a new visitor, so the script asks the OS.
 *  - **Private mode / disabled storage / a locked-down browser.** `localStorage`
 *    throws on read in some configurations. Swallowed, and `system` is used.
 *  - **`matchMedia` missing** (old WebViews, test harnesses). Treated as light, which
 *    is the same fallback `resolveDark(theme, false)` makes at runtime.
 *  - **A bogus value** (`"midnight"`). Ignored, exactly as `pick()` in
 *    `settings-prefs.ts` ignores it, so a hostile or stale key cannot produce a page
 *    with no colours.
 *  - **JavaScript disabled.** No script runs, so the frame keeps the `light` default
 *    baked into `globals.css`. That is a real limitation and it is stated here rather
 *    than papered over; a `<noscript>` cannot receive `matchMedia` either.
 *  - **The runtime and the script disagreeing.** Both are driven off the same key and
 *    the same three values; `tests/first-paint.mjs` asserts the script handles all
 *    three and consults `prefers-color-scheme`, and `tests/settings-prefs.mjs` pins
 *    `resolveDark()` itself to the same table.
 *  - **A page that never becomes visible.** `globals.css` hides the streamed shell
 *    while the resolved theme is dark, because that shell is the *light* variant and
 *    showing it is the flash. That hide must end even if the app's JavaScript fails,
 *    so this script arms a timer that reveals the shell regardless.
 *
 *  - **The timer racing the app.** This is the bug the first version shipped. The
 *    timer fired at 1.5s — inside a normal mobile round trip — and the app's own
 *    reveal waits for `/api/auth/me` before it re-renders with the saved theme. On a
 *    slow load the timer won: it revealed the *light-styled* shell a moment before the
 *    app was ready, which is a white flash in exactly the window the user described
 *    ("before data loads… after the data loads it is ok"). A safety net that can win
 *    the race is not a safety net.
 *
 *    The fix is ordering, not tuning: the reveal is now a **named function** the app
 *    calls the instant it is ready, and the timer is only a last resort at 6s — long
 *    enough that reaching it means hydration never happened at all. `ElskuApp` also
 *    clears the timer when it reveals, so the two cannot both act.
 */

export const THEME_KEY = "elsku_theme";

/**
 * The pre-paint script, as source text.
 *
 * Kept deliberately tiny — it is in the critical path of every single request, and a
 * theme decision is not worth sending the settings module to people who never open
 * Settings. Everything is inside a `try` so that no browser quirk can throw before
 * the page renders, and the class is only written to `<html>`, never to `<body>`.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{
var m="(prefers-color-scheme: dark)";
var s=null;try{s=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}
if(s!=="light"&&s!=="dark")s="system";
var d=s==="dark"||(s==="system"&&!!(window.matchMedia&&window.matchMedia(m).matches));
var r=document.documentElement;
r.setAttribute("data-elsku-theme",d?"dark":"light");
r.style.colorScheme=d?"dark":"light";
window.__elskuReveal=function(){clearTimeout(window.__elskuRevealT);r.setAttribute("data-elsku-ready","")};
window.__elskuRevealT=setTimeout(window.__elskuReveal,6000);
}catch(e){}})()`;

/**
 * The same source, worded to fit in a `dangerouslySetInnerHTML` on a `<script>`.
 *
 * Kept as a function rather than a constant so the size check in
 * `tests/first-paint.mjs` measures what actually ships, not what we wish shipped.
 */
export function themeBootScript(): string {
  return THEME_BOOT_SCRIPT;
}
