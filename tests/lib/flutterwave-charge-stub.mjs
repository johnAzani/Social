/**
 * A stand-in for Flutterwave's checkout + verification API.
 *
 * The cases that decide whether money is safe cannot be produced against the real
 * API on demand: a charge that succeeded while the customer's browser never came
 * back; a charge that is still pending; one that failed; one paid in the wrong
 * amount; a verify endpoint that is down when we ask. So they are produced here.
 *
 * Deliberate properties:
 *  - A charge is only visible by `verify_by_reference` once the test "pays" for it,
 *    so "Flutterwave has never heard of this reference" is a real state, not a moch
 *    convenience.
 *  - `verify_by_reference` and verify-by-id return the shape Flutterwave documents
 *    (major units, `status: "success"` envelope, `data.status` lowercase), because
 *    a stub that is more forgiving than production is worse than no stub.
 *  - `down` makes both verify endpoints fail, which is the one state where the app
 *    must not decide anything.
 */
import http from "node:http";

export const flwStub = {
  /** tx_ref → charge, as Flutterwave would hold it. */
  charges: new Map(),
  /** Payments the test started, for assertions. */
  pageRequests: [],
  verifyCalls: [],
  /** When true, both verify endpoints answer 500. */
  down: false,
  /** When true, verify_by_reference answers as if the reference is unknown. */
  forgetReferences: false,
  /**
   * id (numeric transaction id) → refund rows, as `GET /v3/refunds?id=…` reports them.
   * Amounts are MAJOR units in the charge's currency, like the real endpoint.
   */
  refunds: new Map(),
  /**
   * When true, the refund list answers 400 {"message":"unauthorized"} — a real state
   * for keys that can still create refunds, and the one that must degrade loudly
   * rather than be read as "no refunds".
   */
  refundsUnauthorized: false,
  /** Transfers Flutterwave has executed or knows about, keyed by reference. */
  transfers: new Map(),
  refundCalls: [],
  /** Dated listing calls, so a suite can prove the fallback is used (and bounded). */
  dateRefundCalls: [],
};

function send(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Record a charge the way Flutterwave does after a successful payment. */
export function payCharge(txRef, { amount, currency = "NGN", status = "successful", id } = {}) {
  const charge = {
    id: id ?? 700000 + flwStub.charges.size + 1,
    tx_ref: txRef,
    flw_ref: `FLW-${txRef}`,
    amount: amount ?? 0,
    charged_amount: amount ?? 0,
    currency,
    status,
    payment_type: "card",
    created_at: new Date().toISOString(),
  };
  flwStub.charges.set(txRef, charge);
  return charge;
}

export function resetStub() {
  flwStub.charges.clear();
  flwStub.pageRequests.length = 0;
  flwStub.verifyCalls.length = 0;
  flwStub.down = false;
  flwStub.forgetReferences = false;
  flwStub.refunds.clear();
  flwStub.refundsUnauthorized = false;
  flwStub.transfers.clear();
  flwStub.refundCalls.length = 0;
  flwStub.dateRefundCalls = [];
}

/**
 * Record a refund against a charge, the way Flutterwave does once one is completed.
 * `amount` is in MAJOR units of the charge's currency.
 */
export function refundCharge(transactionId, { amount, status = "completed", partial = true, id } = {}) {
  const key = String(transactionId);
  const rows = flwStub.refunds.get(key) || [];
  const refund = {
    id: id ?? 900000 + rows.length + 1,
    TransactionId: Number(key),
    // Documented shape of the listing: the charge is identified on the row itself,
    // which is the only way a refund can be attributed when we never learned the id.
    TxId: Number(key),
    AmountRefunded: amount ?? 0,
    status,
    createdAt: new Date().toISOString(),
    meta: JSON.stringify({ isPartialRefund: partial }),
  };
  rows.push(refund);
  flwStub.refunds.set(key, rows);
  return refund;
}

export async function startFlwStub(port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://stub");
    let raw = "";
    req.on("data", (b) => (raw += b));
    req.on("end", () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }

      // ---- Control surface, for a suite running in a different process: the stub
      // lives in the harness and the suite is a child process, so it must be driven
      // over HTTP rather than by touching this module's state directly.
      if (url.pathname === "/__stub/pay" && req.method === "POST") {
        const charge = payCharge(String(body.tx_ref || ""), {
          amount: Number(body.amount || 0),
          currency: String(body.currency || "NGN"),
          status: String(body.status || "successful"),
          id: body.id != null ? Number(body.id) : undefined,
        });
        return send(res, 200, { ok: true, charge });
      }
      if (url.pathname === "/__stub/refund" && req.method === "POST") {
        const refund = refundCharge(body.transaction_id, {
          amount: Number(body.amount || 0),
          status: String(body.status || "completed"),
          partial: body.partial !== false,
          id: body.id != null ? Number(body.id) : undefined,
        });
        return send(res, 200, { ok: true, refund });
      }
      if (url.pathname === "/__stub/refunds-unavailable" && req.method === "POST") {
        flwStub.refundsUnauthorized = Boolean(body.on);
        return send(res, 200, { ok: true, on: flwStub.refundsUnauthorized });
      }
      if (url.pathname === "/__stub/transfer" && req.method === "POST") {
        // A transfer Flutterwave has executed: what the withdrawal sweep looks for.
        flwStub.transfers.set(String(body.reference || ""), {
          id: body.id ?? 500000 + flwStub.transfers.size + 1,
          reference: String(body.reference || ""),
          status: String(body.status || "successful"),
          amount: Number(body.amount || 0),
          currency: String(body.currency || "NGN"),
        });
        return send(res, 200, { ok: true, transfer: flwStub.transfers.get(String(body.reference || "")) });
      }
      if (url.pathname === "/__stub/down" && req.method === "POST") {
        flwStub.down = Boolean(body.down);
        return send(res, 200, { ok: true, down: flwStub.down });
      }
      if (url.pathname === "/__stub/reset" && req.method === "POST") {
        resetStub();
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/__stub/state" && req.method === "GET") {
        return send(res, 200, {
          ok: true,
          charges: [...flwStub.charges.values()],
          verifyCalls: flwStub.verifyCalls,
          down: flwStub.down,
        });
      }

      // ---- Checkout: hand back a link that never gets used in these tests.
      if (url.pathname === "/v3/payments" && req.method === "POST") {
        flwStub.pageRequests.push(body);
        return send(res, 200, { status: "success", data: { link: "https://checkout.test/pay" } });
      }

      // ---- FX quote, so the funding route can compute a USD amount.
      if (url.pathname === "/v3/transfers/rates") {
        const dest = Number(url.searchParams.get("amount") || 0);
        return send(res, 200, {
          status: "success",
          data: {
            rate: 1500,
            source: { currency: "USD", amount: dest / 1500 },
            destination: { currency: "NGN", amount: dest },
          },
        });
      }

      // ---- The lookup the sweep depends on.
      if (url.pathname === "/v3/transactions/verify_by_reference") {
        const ref = String(url.searchParams.get("tx_ref") || "");
        flwStub.verifyCalls.push({ kind: "reference", ref });
        if (flwStub.down) return send(res, 500, { status: "error", message: "Service unavailable" });
        const charge = flwStub.forgetReferences ? null : flwStub.charges.get(ref);
        if (!charge) {
          // Documented behaviour for an unknown reference.
          return send(res, 404, { status: "error", message: `No transaction was found for this id: ${ref}` });
        }
        return send(res, 200, { status: "success", message: "Transaction fetched", data: charge });
      }

      // ---- Refund history for one charge. Filtered by `id`, exactly like the docs
      // say; an unknown id is an empty list, not an error.
      if (url.pathname === "/v3/refunds" && req.method === "GET") {
        const id = String(url.searchParams.get("id") || "");
        const from = String(url.searchParams.get("from") || "");
        const to = String(url.searchParams.get("to") || "");
        if (flwStub.refundsUnauthorized) return send(res, 400, { status: "error", message: "unauthorized" });
        if (flwStub.down) return send(res, 500, { status: "error", message: "Service unavailable" });

        // Dated listing: every refund whose charge was created in the window, and each
        // row says which charge it belongs to. This is the documented shape, and it is
        // what makes a charge with no stored id answerable at all.
        if (from || to) {
          flwStub.dateRefundCalls.push({ from, to });
          const all = [];
          for (const rows of flwStub.refunds.values()) all.push(...rows);
          const inWindow = all.filter((r) => {
            const day = String(r.createdAt || "").slice(0, 10);
            return (!from || day >= from) && (!to || day <= to);
          });
          return send(res, 200, { status: "success", message: "Refunds fetched", data: inWindow });
        }

        flwStub.refundCalls.push({ id });
        const rows = flwStub.refunds.get(id) || [];
        return send(res, 200, { status: "success", message: "Refunds fetched", data: rows });
      }

      // ---- Transfer lookup, which the withdrawal sweep depends on.
      if (url.pathname === "/v3/transfers" && req.method === "GET") {
        const reference = String(url.searchParams.get("reference") || "");
        if (flwStub.down) return send(res, 500, { status: "error", message: "Service unavailable" });
        const transfer = flwStub.transfers.get(reference);
        return send(res, 200, { status: "success", data: transfer ? [transfer] : [] });
      }

      // ---- The lookup the browser redirect uses.
      const byId = url.pathname.match(/^\/v3\/transactions\/([^/]+)\/verify$/);
      if (byId) {
        const id = decodeURIComponent(byId[1]);
        flwStub.verifyCalls.push({ kind: "id", ref: id });
        if (flwStub.down) return send(res, 500, { status: "error", message: "Service unavailable" });
        const charge = [...flwStub.charges.values()].find((c) => String(c.id) === id);
        if (!charge) return send(res, 404, { status: "error", message: "No transaction found" });
        return send(res, 200, { status: "success", message: "Transaction fetched", data: charge });
      }

      return send(res, 404, { status: "error", message: `stub: no route ${req.method} ${url.pathname}` });
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server };
}
