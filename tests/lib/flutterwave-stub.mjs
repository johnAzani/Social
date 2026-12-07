/**
 * A stand-in for Flutterwave's payout + FX endpoints.
 *
 * The withdrawal path cannot be exercised against the real API without sending
 * real money to real bank accounts, and the interesting cases are precisely the
 * ones you cannot ask the real API for: a transfer that times out, one that is
 * later found to have failed, one the provider has never heard of. So the suite
 * runs against this, and the app only ever talks to it because
 * `FLUTTERWAVE_API_BASE` is a loopback origin (see src/lib/flutterwave.ts).
 *
 * It is stateful on purpose and shared across requests, because "the POST timed
 * out but the transfer exists" is a fact about the provider, not about one call.
 *
 *   mode = "ok"        POST /v3/transfers succeeds, and the reference is remember-
 *                      ed — later status lookups report SUCCESSFUL.
 *   mode = "lose_reply"  the transfer IS created, but the reply is a 503, so the app
 *                      cannot know. A retry must find it by reference, not resend.
 *   mode = "fail_sync"  the transfer is created as FAILED: the provider says no.
 *   mode = "never"      nothing is created and no reply arrives (network timeout app-side).
 *   mode = "lookup_error" status lookups fail, so the app cannot know anything.
 *
 * POST /v3/transfers is at-most-once per reference, exactly as the real API
 * documents: a repeat reference is answered from the existing transfer instead of
 * creating a second one. That is what makes "send it again" safe to test.
 */
import http from "node:http";

export const stub = {
  /** "ok" | "lose_reply" | "fail_sync" | "never" */
  mode: "ok",
  /** reference → { status, id, amount } */
  transfers: new Map(),
  /** Every request the app made, in order. */
  calls: [],
  rates: { rate: 1500, sourceAmount: null },
};

function reset() {
  stub.mode = "ok";
  stub.transfers.clear();
  stub.calls.length = 0;
  stub.rates = { rate: 1500, sourceAmount: null };
}

function send(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function startStub(port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://stub");
    const path = url.pathname;
    const method = req.method || "GET";
    let raw = "";
    req.on("data", (b) => (raw += b));
    req.on("end", () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = {};
      }
      stub.calls.push({ method, path, query: Object.fromEntries(url.searchParams), body });

      // ---- Control surface, for a suite running in a different process.
      // The harness starts this stub, then spawns the suite; a module-level object
      // cannot cross that boundary, so the suite drives the stub over HTTP.
      if (path === "/__stub/mode" && method === "POST") {
        stub.mode = String(body.mode || "ok");
        return send(res, 200, { ok: true, mode: stub.mode });
      }
      if (path === "/__stub/state" && method === "GET") {
        return send(res, 200, {
          ok: true,
          mode: stub.mode,
          transfers: [...stub.transfers.values()],
          calls: stub.calls.length,
        });
      }
      if (path === "/__stub/reset" && method === "POST") {
        reset();
        return send(res, 200, { ok: true });
      }

      // ---- FX: the quote must exist, or the route refuses before touching money.
      if (path === "/v3/transfers/rates") {
        const dest = Number(url.searchParams.get("amount") || 0);
        const rate = Number(stub.rates.rate || 1500);
        return send(res, 200, {
          status: "success",
          data: {
            rate,
            source: { currency: "NGN", amount: Math.round(dest * rate * 100) / 100 },
            destination: { currency: "USD", amount: dest },
          },
        });
      }

      // ---- Payouts
      if (path === "/v3/transfers" && method === "POST") {
        const ref = String(body.reference || "");
        if (stub.mode === "never") return; // no reply at all: app-side timeout
        const existing = stub.transfers.get(ref);
        if (existing) {
          // At-most-once per reference: never create a second transfer.
          return send(res, 200, {
            status: "success",
            message: "Transfer already exists",
            data: { ...existing, reference: ref },
          });
        }
        const status = stub.mode === "fail_sync" ? "FAILED" : "SUCCESSFUL";
        const row = {
          id: 90000 + stub.transfers.size,
          status,
          account_number: String(body.account_number || ""),
          amount: Number(body.amount || 0),
          currency: String(body.currency || "USD"),
          reference: ref,
          complete_message: status === "FAILED" ? "Bank rejected the beneficiary account" : "Transfer complete",
        };
        stub.transfers.set(ref, row);
        if (stub.mode === "lose_reply") {
          return send(res, 503, { status: "error", message: "Service temporarily unavailable" });
        }
        return send(res, 200, { status: "success", message: "Transfer Queued", data: row });
      }

      // ---- Status lookup by reference: returns [] when the provider never saw it.
      if (path === "/v3/transfers" && method === "GET") {
        // "We cannot ask right now" — distinct from "no such transfer", and the one
        // case where the app must not guess.
        if (stub.mode === "lookup_error") {
          return send(res, 500, { status: "error", message: "Internal server error" });
        }
        const ref = String(url.searchParams.get("reference") || "");
        const row = stub.transfers.get(ref);
        return send(res, 200, {
          status: "success",
          message: "Transfers fetched",
          data: row ? [row] : [],
        });
      }

      return send(res, 404, { status: "error", message: `stub: no route ${method} ${path}` });
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server, reset };
}
