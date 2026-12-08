# Plan: money visibility, reversals, admin tools, store escrow

Work in progress on `arena/09e328ee-social`. Written before the code, from the
audit and the provider documentation (see `docs/PROGRESS.md` for the outcome).

## The four items

### 1. The wallet UI lies about two statuses (from #161, #162)

`GET /api/wallet` now returns `refunded` and `review` rows, and `walletTxView` has
no case for either:

- a refunded withdrawal falls through to the default and renders "Withdrawal to
  bank −$25.00" **twice** (debit + refund), indistinguishable from a real second
  payout, with no badge at all;
- a `review` payment renders as an ordinary debit.

Also missing: `?payment=processing|failed|review|not_found|error` — the callback
redirects to all of them and the app only understands `success` and `cancelled`, so
the customer gets a silent no-op after the case #162 exists to handle.

Fix: label + badge + sign per status, and a message for every `payment` value the
callback can produce. The rule for the label: **the amount shown must match what
happened to the balance**, not what the type usually means.

### 2. Reversals (chargebacks) are invisible

Verified from the docs, not assumed:

- refund webhooks are **off by default** ("reach out to the internal team to enable
  them"), so detection must be a pull;
- `verify` **keeps reporting `successful` after a refund**, so this cannot live in
  `settleCharge` or the sweep would keep seeing paid charges as paid;
- `GET /v3/refunds?id=<transaction id>` filters by the numeric transaction id we
  already store in `flw_tx_id` — that is the join key, and it needs no new column;
- a refund row carries `AmountRefunded`, a status (`completed*`, `processing`,
  `pending-*`, `failed`) and `meta.isPartialRefund`; **partial refunds are real**,
  so the clawback is proportional, not all-or-nothing;
- `GET /v3/refunds` can answer **400 unauthorized** on a key that can still create
  refunds, so the check must degrade loudly and never block anything.

Fix: `src/lib/payments/reversals.ts` — for every completed Flutterwave charge that
has not been reversed yet, ask for its refunds and record what it finds in
`refund_cents` / `reversal_state` on the transaction. The debit is guarded on the
delta it recorded, so a repeated sweep debits once. Balance may go negative: the
customer got their money back, and refusing the reversal would just hide it.

### 3. The recovery machinery has no interface

`settleWithdrawals` and `sweepPendingPayments` exist but the admin UI only calls
`errors`, `funnel`, `ads`, `reports`. Nobody can see a stuck payout or a `review`
payment, and the only way to force a settlement is `curl`.

Fix: `GET /api/admin/money` (pending withdrawals with age, review payments with the
expected/paid numbers, reversal state) + `POST /api/admin/payments/settle` (force a
sweep for one row) + a panel in the existing admin view.

### 4. Store escrow is theatre

`purchase` writes `escrow_cents: 0` and pays the seller immediately, while the
schema comment, the purchase comment and three branches of the dispute route all
describe an escrow that never exists. That is worse than either honest option: it
is code that looks like a guarantee and is not one.

Decision: **delete the pretence, keep the protection.** Escrow would need a release
trigger; the only thing that could trigger it is something that does not exist
(there is no delivery confirmation). The buyer's protection is the dispute route,
which already refuses to be contingent on the seller having the money. So:
- charge, order and seller payout become **one `db.batch()`** (they were three
  statements, and a crash between them is an untracked debit — the #161 failure
  again, one layer out);
- drop `escrow_cents` (never non-zero, so dropping it loses nothing);
- keep `released_at` / `confirmed_at` only in the additive list so old databases
  do not lose columns, and stop pretending they mean something;
- the dispute route refunds the buyer from live balance, exactly once.

## Not doing

- **Making escrow real.** It needs a delivery-confirmation flow the product does not
  have, and #161's lesson was that a state with no way out is worse than no state.
- **Auto-reversing wallet spends** (pro, boost, tips) when a charge is reversed.
  Deciding which of a user's purchases to un-grant is a product question, not a
  correctness one. Record the reversal, make it visible, leave the decision.
