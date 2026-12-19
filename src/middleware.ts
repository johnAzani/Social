import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { BUILD_ID } from "@/generated/build-id";

/**
 * Every response this application produces wears its build id.
 *
 * WHY (docs/DEVICE-KNOWLEDGE.md §32, §34): the pulse diary brought back eight
 * `503`s on `/api/conversations` — routes where NO route in this repo can emit
 * that status (ten routes in all of `src/` return a 503 and not one of them is
 * a chat route) — and the error ledger for the same window was empty. The
 * reading that fits every fact is that the platform refused and our code never
 * ran: a witness inside the house cannot testify to somebody being turned away
 * at the gate. The same window held 29 requests at 8.1–8.8 s across six
 * unrelated routes with zero errors, and from the client side "our slowness"
 * and "the radio's slowness" are one indistinguishable number.
 *
 * The client-side fetch probe now copies this header into its `http` and `slow`
 * lines as `srv=<build>`. A diary row that carries a build id came from our
 * code and can be argued about in our code; a row that carries `srv=-` did not
 * come from us at all, and stops being a mystery debated from the wrong side of
 * the gate. Provenance is the half that is always knowable, so it ships.
 *
 * WHAT THIS DELIBERATELY DOES NOT STAMP: handling time. Measured on a live
 * server, `NextResponse.next()` returns in ~1 ms while the route it forwards to
 * slept 250 ms — the middleware runs BEFORE the handler, so a number taken here
 * would have been middleware overhead wearing the name "server time" (§28.4:
 * verify the command against the toolchain that runs it). The only way to see
 * the handler's cost from here is to `await fetch()` it, which re-enters the
 * chain and buffers the body — a real cost on an app whose chat page polls every
 * 3.5 s. So the timing half stays unshipped rather than shipped dishonestly, and
 * the client keeps measuring the whole round trip.
 */
export function middleware(_req: NextRequest) {
  const res = NextResponse.next();
  res.headers.set("x-elsku-build", BUILD_ID);
  return res;
}

export const config = {
  // Everything the app serves except what never reaches a handler. Two clauses,
  // and each one was proved load-bearing by taking it out and watching a path
  // change sides (`tests/app-pulse.mjs`):
  //   `_next/`  — the framework's own routes. `/_next/image` carries no dot, so
  //               nothing else would exclude it.
  //   `.*\\..*`   — anything with an extension: chunks, icons, the manifest.
  // There is deliberately no `icons/` clause. It was written first, and removing
  // it changed nothing — `/icons/icon-192.png` is already excluded by having a
  // dot. A clause no test can fail is a clause that lies about being needed.
  matcher: ["/((?!_next/|.*\\..*).*)"],
};
