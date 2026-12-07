/**
 * SERVER ONLY — live Flutterwave transfer rates.
 *
 * Flutterwave converts currencies at its own rates, updated 3–4 times daily;
 * the same rates are exposed to merchants via GET /v3/transfers/rates.
 * This is the ONLY FX oracle in the app. There is no static fallback by
 * design: when this returns null, callers must refuse the money movement
 * (no payment started / nothing deducted) rather than quote a wrong rate.
 *
 * Response shape (verified against Flutterwave v3 docs):
 *   GET /v3/transfers/rates?amount=<destination amount>&destination_currency=GHS&source_currency=USD
 *   → { status: "success", data: { rate: <NGN or GHS per 1 USD>,
 *        source: { currency, amount }, destination: { currency, amount } } }
 *
 * IMPORTANT: `amount` in the query is the DESTINATION currency amount; `rate`
 * is destination units per 1 source unit.
 */

import { flutterwaveApiBase } from "./flutterwave";

export interface LiveTransferRate {
  rate: number; // destination units per 1 source unit
  sourceAmount: number; // amount debited from the source side
  destinationAmount: number;
}


export async function getFlutterwaveTransferRate(args: {
  sourceCurrency: string;
  destinationCurrency: string;
  destinationAmount: number;
}): Promise<LiveTransferRate | null> {
  const flwKey = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!flwKey) return null;
  const src = String(args.sourceCurrency).toUpperCase();
  const dest = String(args.destinationCurrency).toUpperCase();
  const amount = Number(args.destinationAmount);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const url = `${flutterwaveApiBase()}/v3/transfers/rates?amount=${encodeURIComponent(amount)}&destination_currency=${encodeURIComponent(dest)}&source_currency=${encodeURIComponent(src)}`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${flwKey}` },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      data?: { rate?: number | string; source?: { amount?: number | string }; destination?: { amount?: number | string } } | null;
    };
    const rate = Number(data.data?.rate);
    const sourceAmount = Number(data.data?.source?.amount);
    const destAmount = Number(data.data?.destination?.amount);
    if (
      !res.ok ||
      data.status !== "success" ||
      !Number.isFinite(rate) || rate <= 0 ||
      !Number.isFinite(sourceAmount) || sourceAmount <= 0
    ) {
      console.error("flutterwave transfers/rates returned an unusable payload", { src, dest, httpStatus: res.status, fwStatus: data.status });
      return null;
    }
    return { rate, sourceAmount, destinationAmount: Number.isFinite(destAmount) && destAmount > 0 ? destAmount : amount };
  } catch (err) {
    console.error("flutterwave transfers/rates unreachable — refusing the operation (no static FX fallback)", err);
    return null;
  }
}
