# Engineering rules

Non-negotiable. They exist because each one was learned by shipping something that
was wrong in a way tests and types could not see.

---

## 1. Research to the thinnest detail before changing anything

Before writing code, read the actual provider documentation, the actual code path,
and the actual failure the work is meant to prevent. Not the summary of it, and not
what the last project did. "Research" here means a specific standard, not a vibe:

- **Read the source of truth, at the level of the field.** Provider docs, not blog
  posts about the docs: which endpoint, which parameter, which unit (major vs minor,
  kobo vs naira, naira vs cents), which header, which status string, which error
  code. Where a page is unavailable, say so and work from an independent
  implementation that cites the documented shape — and record the doubt.
- **Trace the whole path in this repo before proposing a design.** Every writer of
  the data, every reader, every retry, every caller. Grep first: the answer to "does
  this exist?" is `grep`, never memory.
- **Name the failure modes explicitly, including the ones that are not crashes.**
  Lost response, duplicate delivery, out-of-order delivery, a webhook that was never
  configured, a clock, a currency, an empty database on a fresh deployment, a
  provider that returns 200 with `status: "error"`.
- **Check what the guarantee actually rests on.** "The provider retries" is not a
  guarantee if retries are a dashboard toggle. "It is signed" is not a guarantee if
  the signature is a static secret. Prefer the mechanism we control — a pull, a
  constraint, an atomic write — over a mechanism someone else can turn off.
- **Write the decision and its cost into the pull request** before the code: what was
  chosen, what was rejected, and why. If two options are close, say which assumption
  would flip the choice.

If research contradicts the plan, the plan changes. That is the point of doing it
first, and it has already happened repeatedly in this repo: an assumed
provider-side `tx_ref` filter that does not exist, a webhook that turned out to be a
shared secret rather than a signature, an idempotency scheme that could not tell a
retry from a deliberate second action.

## 2. Money moves once per intent, and atomically — or not at all

The three rules that took four PRs to make true (#159, #160, #161, #162), applied to
anything that creates, destroys or moves value:

- **One atomic write per decision.** Intent and debit in the same `db.batch()`; the
  guard lives in the `WHERE`, so a refused operation writes *nothing* — never a row
  that says "refunded" for money that never moved.
- **A state change is a claim, not a check.** `UPDATE … WHERE status = 'pending'`,
  then every dependent write guarded by `EXISTS (… status = 'processing')`. The
  guard is what makes duplicates no-ops; a read-then-write is a race.
- **Never decide on silence.** A timeout, a 5xx, an unreachable provider means *we do
  not know*. Leave the row open and retry; that is recoverable. A refund or a
  cancellation on an unknown outcome is how someone gets paid twice.
- **Nothing a client sends is trusted.** Query strings, webhook bodies, and reported
  statuses are identifiers at most. The provider's own API is the authority, and the
  amount is compared against what we quoted — every time, from every source.

## 3. Every important state has a way out

A status that nothing ever reads again is a promise nobody kept — `pending_payout`
sat unread for months while users were told "we'll process it shortly". For every
terminal-looking state, answer: *what moves this forward?* If the answer is "a
scheduled job that does not exist", build the sweep.

- Prefer a **pull over a push** for anything that must not be lost: we control when
  we ask, it needs no dashboard setting, no inbound connectivity, and no cooperation.
- Fire-and-forget sweeps on ordinary requests (like `kickPaymentSweep`) are the
  default; an unattended cron is the belt to that braces, never the only strap.
- Housekeeping must never fail a user's request, and must never move money on a
  guess.

## 4. Prove the test fails first

A suite that passes against the code you are replacing proves nothing. Before
reporting green: stash the fix, run the new suite against the old behaviour, and
count the failures. Put that count in the PR. If nothing fails, the test is
decoration.

The failure has to happen at the layer the report came from — see rule 9. A suite
that goes red for the right words in the wrong place is still decoration.

## 5. Verify the way CI verifies

Local green on a warm dev database is not evidence.

- `rm -rf .wrangler` first: CI builds the schema from **empty**, and an empty database
  has already caught a migration ordering bug that a populated one hid.
- `next start` on a production build, in CI's step order, then the harness suites on
  their own.
- `tsc --noEmit` clean and `npm run build` page count unchanged.
- A suite that needs a provider is driven through a stub the app only reaches over
  loopback — never by mocking the app's own code.

## 6. Fixtures must be the app's database

Suites read and write the database the server is actually using
(`tests/lib/testdb.mjs`), open it immediately before use and close it immediately
after. A stub or fixture that lives in a different process cannot be shared by
import — drive it over HTTP (see `tests/lib/flutterwave-charge-stub.mjs`).

## 7. Change a test only when the contract changed — and say so

Re-baselining an expectation to make CI green is how a real bug gets buried. If a
behaviour change is deliberate, write down what changed, why, and what the customer
now sees, in the PR **and** in `docs/PROGRESS.md`. Both times this rule was used
(an underpayment becoming `review`, a "cancelled" return crediting a real payment),
the reasoning is in the log rather than in someone's memory.

## 8. Honest interfaces

Never report success for work that did not happen. The withdrawal route used to
return `completed` with no provider configured; a payment callback used to say
`success` for money it had not credited. If a feature is unconfigured, say so in the
response, log it once per boot, and let the UI show the truth.

## 9. Test the layer the person touches

A report from a device is a claim about **composition**, not about a component.
Tapping Save in the crop editor closed the editor with no explanation, and for
three rounds every pin agreed the explanation existed: source regexes proved the
sentence was in the file, and a server-render of the editor proved it draws a red
`role="alert"`. Both were true. The sheet was rendering the editor *inside* its own
click-to-dismiss backdrop, so the Save tap bubbled up and unmounted the sheet along
with the alert it had just set. Nothing that watched the editor alone could ever
have seen it.

- **Reproduce the report before fixing it**, at the layer it arrived from: mount the
  real components together in a real DOM (`tests/lib/dom.mjs`), dispatch the real
  event, and assert what the person sees — not what the component returns.
  `tests/crop-refusal-dom.mjs` is the exemplar.
- **Watch the harness flatter the bug.** The first version of that suite spied on
  `onClose` instead of unmounting, so the refusal stayed on screen and the silent
  close would have reported green. A harness must do what the app does.
- **Derive the strings.** The refusal sentence comes from the same label map and
  route template the server uses, so a rename fails the suite instead of leaving a
  stale expectation passing.
- **"You already fixed this" means the layer is wrong.** Believe the report and go
  looking one level up — the host, the router, the bundle, the nesting — before
  re-fixing the thing that was already correct.

## 10. Overlays contain their clicks; backdrops dismiss only on their own

Two invariants, enforced across every component by `tests/overlay-composition.mjs`:

- **A. Every full-screen root calls `stopPropagation`**, so no tap inside an overlay
  can reach a host behind it. A self-click guard is *not* containment: it stops the
  dialog closing, but the click still travels on.
- **B. A full-screen root that dismisses does so only when the tap landed on the
  root itself** (`e.target === e.currentTarget`), so no descendant can close a dialog
  by being used.

Two allowlists, both required to still match something — a fossil entry is a hole
that looks like a decision: full-screen **layout panes** (the chat pane, which is
not a dialog) and **viewers** (story feed, photo lightbox), where tapping anywhere
to dismiss is the feature. Viewers still satisfy A.

Because both invariants hold everywhere, *where* an overlay is rendered can no
longer break it — but render overlays as **siblings** of a backdrop, not children,
so the tree reads the way it behaves. The sweep found 18 dialog backdrops and 6
overlays that violated this after the reported bug was already fixed; the class was
the bug, not the instance.

## 11. A listing query is a privacy boundary, not only a byte gate

`src/app/api/media/[id]/route.ts` refuses to *serve* gated bytes, and it is easy to
read that as the whole story. It is not:

- A **chat voice note is stored with `purpose = 'voice'`**, which the byte gate does
  not cover. Its id is a bearer token; the only thing keeping it off the open web is
  that no public query ever lists it.
- So the exclusion is written twice in `users/[username]/media` — by `purpose`, *and*
  by "referenced from `messages.media_url`". Either clause alone would have leaked
  one of the two shapes.

Generalise before trusting a new listing endpoint:

- **Ask what the reader can already see, not what the row contains.** Public means
  publicly on show *right now*: a live post, an unexpired story, the current avatar or
  cover. Deleted posts, expired stories, superseded photos and ad creatives belong to
  their owner's own view, badged as such, and nowhere else.
- **A parameter must not be a lever on somebody else's account.** `visibility=private`
  from a stranger returns exactly the public set — same rows, same shape, `scope:
  "public"` — not an error that hints the private set exists.
- **Totals and pages have different jobs.** Filters narrow the page; `totals` always
  describe the whole visible collection, so the header does not move while filtering.
- **Answer, don't go quiet.** A profile that does not exist is a 404; a private account
  is `restricted: "private"`, blocked is `"blocked"`, suspended is `"suspended"`. An
  empty grid that does not say why is the silence this repo keeps paying for.
- **Prove the leak, not the crash.** When mutating a privacy query to show a test has
  teeth, keep placeholder arity valid: a binding error turns five checks red for a
  reason that proves nothing about who can see what. The red message must name the
  leak.

## 12. Pick is not commit

A file a thumb just chose is already on the device. Showing it back costs
nothing; uploading it "just in case" costs mobile data, orphaned rows, and the
one chance to catch a mistake. So:

- **Preview from local bytes.** `URL.createObjectURL` on pick; render the image,
  the video's first frame (`preload="metadata"`), a player for audio. A sentence
  about an attachment ("Attached image (image/jpeg)") is not a preview.
- **Upload at the commit.** Post, Send — the tap that means "I mean it". Publish
  what the upload returns, never the object URL.
- **Cancel refunds everything.** Every exit (backdrop, X, cancel, leaving the
  chat) revokes its object URLs and stages nothing. One door out of a composer,
  and the suite counts the doors.
- **A refusal at commit time stays in the sheet**, in red, with the text and the
  preview intact (rule 3, rule 8). A toast that closes the sheet is silence.
- **A taller sheet still scrolls inside itself** on a phone (rule: bottom sheets
  own their scroll). A preview that makes the sheet clip is a new bug, not a
  feature landing.

`tests/composer-preview.mjs` pins all of it; `src/components/AttachmentPreview.tsx`
is the shared eye.
