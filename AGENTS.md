# Working on Elsku

The rules for changing this repository are in **[`docs/ENGINEERING.md`](docs/ENGINEERING.md)**.
Read it before touching anything. The short version:

1. **Research to the thinnest detail first.** Provider docs at field level (units,
   headers, status strings), the whole code path in this repo, and every failure mode
   — including the ones that are not crashes. Write the decision and what was rejected
   into the PR before the code.
2. **Money moves once per intent, atomically, or not at all.** One `db.batch()` per
   decision, the guard in the `WHERE`, state changes as claims, and never decide on
   silence.
3. **Every important state has a way out.** A status nothing reads again is a promise
   nobody kept. Prefer a pull over a push.
4. **Prove the test fails first.** Run the new suite against the old code and put the
   failure count in the PR.
5. **Verify the way CI verifies.** Fresh `.wrangler`, `next start`, CI's order.
6. Never re-baseline a test to make CI green without documenting the contract change.
7. Never report success for work that did not happen.

## Commands

```bash
rm -rf .wrangler            # CI starts from an empty database — do the same
npm ci && npx tsc --noEmit && npm run build
npm run test:all            # needs a server on :3000 for most suites; the harness
                            # suites (fcm, payment, withdraw, settle) start their own
```

## Where things are

- `src/lib/db.ts` — schema, additive migrations, `db.batch()` (D1's atomic primitive).
- `src/lib/payments/settle.ts` — the only place a Flutterwave charge becomes value.
- `src/lib/payments/sweep.ts` — reconciliation for money in.
- `src/lib/withdrawals.ts` — reconciliation for money out.
- `tests/lib/*` — provider stubs; loopback only, driven over HTTP by the suites.
- `docs/PROGRESS.md` — what changed and why, appended at the end.
