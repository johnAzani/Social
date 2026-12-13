"use client";

/** Printable funding invoice for an ad campaign (owner or admin only). */
import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";

type Invoice = {
  id: string;
  campaign_id: string;
  amount_cents: number;
  currency: string;
  fx_rate: number;
  business_name: string;
  tax_id: string;
  country: string;
  issued_at: number;
  advertiser_name: string;
  headline: string;
  format: string;
  status: string;
  owner_username: string;
};

export default function InvoicePage() {
  const params = useParams<{ id: string }>();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/ads/invoice/${encodeURIComponent(params.id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setInv(d.invoice as Invoice))
      .catch(() => setError("Invoice not found or not yours."));
  }, [params.id]);

  const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

  return (
    <div className="min-h-screen bg-white text-zinc-900">
      <div className="max-w-xl mx-auto px-6 py-8 space-y-6">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-xl font-black">Elsku</div>
            <div className="text-[11px] text-zinc-500">Advertising invoice</div>
          </div>
          <button
            onClick={() => window.print()}
            className="rounded-lg bg-zinc-900 text-white text-xs font-bold px-3 py-2 print:hidden"
          >
            Print / Save PDF
          </button>
        </div>
        {error ? (
          <p className="text-sm text-rose-600">{error}</p>
        ) : !inv ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <div className="font-bold uppercase tracking-wide text-zinc-500">Billed to</div>
                <div className="mt-1 font-semibold">{inv.business_name || `@${inv.owner_username}`}</div>
                {inv.tax_id && <div>Tax ID: {inv.tax_id}</div>}
                {inv.country && <div>{inv.country}</div>}
              </div>
              <div className="text-right">
                <div className="font-bold uppercase tracking-wide text-zinc-500">Invoice</div>
                <div className="mt-1 font-mono">{inv.id}</div>
                <div>{new Date(inv.issued_at).toLocaleDateString()}</div>
              </div>
            </div>
            <table className="w-full text-xs border-t border-zinc-200">
              <thead>
                <tr className="text-left text-zinc-500">
                  <th className="py-2 font-semibold">Description</th>
                  <th className="py-2 font-semibold">Campaign</th>
                  <th className="py-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-zinc-200">
                  <td className="py-2">Ad campaign funding — {inv.format.replace(/_/g, " ")}</td>
                  <td className="py-2">
                    {inv.advertiser_name}
                    {inv.headline ? ` · ${inv.headline}` : ""}
                  </td>
                  <td className="py-2 text-right font-semibold">{usd(inv.amount_cents)}</td>
                </tr>
              </tbody>
            </table>
            <div className="flex justify-end text-sm font-black">
              <div className="text-right">
                <div>Total (USD)</div>
                <div>{usd(inv.amount_cents)}</div>
                {inv.currency !== "USD" && inv.fx_rate > 0 && (
                  <div className="text-xs font-semibold text-zinc-500">
                    ≈ {((inv.amount_cents / 100) * inv.fx_rate).toFixed(2)} {inv.currency} at {inv.fx_rate.toFixed(2)}
                    /USD on issue
                  </div>
                )}
              </div>
            </div>
            <p className="text-[10px] text-zinc-500">
              Budget is held in escrow and drawn down per verified view; unspent balance is refundable when the campaign
              ends. Prices exclude any applicable local taxes.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
