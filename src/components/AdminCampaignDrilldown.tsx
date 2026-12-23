"use client";

/**
 * Admin console — campaign drill-down.
 *
 * The Overview tab answers "how is the platform doing"; this answers "how is
 * *this campaign* doing". It pulls one aggregated report per campaign
 * (GET /api/admin/ads/<id>) covering delivery and pacing, the daily series,
 * A/B variant performance, targeting actually in force, policy/landing/creative
 * scan artefacts, top placements, invoices, and an aggregated audience
 * breakdown. Audience data is grouped counts only — no per-viewer rows are ever
 * returned, so this stays safe to show on a shared ops screen.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ago, compact, pct1, stamp, usd, BarChart, CARD, Kpi, LineChart, Section, ShareBar, SUBTLE } from "./AdminUi";
import { maxAdSecondsFor } from "@/lib/ad-limits";

type Scan = Record<string, unknown> | null;

type Report = {
  campaign: {
    id: string;
    advertiser_name: string;
    contact: string;
    format: string;
    payment_mode: string;
    status: string;
    headline: string;
    creative_type: string;
    creative_url: string;
    /** Measured length of the creative in ms; 0 when it has none or none was read. */
    creative_duration_ms: number;
    brand_logo_url: string;
    cta_text: string;
    cta_url: string;
    post_id: string;
    cpv_cents: number;
    creator_share_pct: number;
    budget_cents: number;
    spent_cents: number;
    refunded_cents: number;
    starts_at: number;
    ends_at: number;
    active_hours: string;
    created_at: number;
    updated_at: number;
    rejection_reason: string;
    owner_username: string;
    owner_kyb_status: string;
    owner_business: string;
    targeting: {
      locations: string;
      gender: string;
      age_min: number;
      age_max: number;
      interests: Array<{ id: string; label: string }>;
      segment: string;
      audience: string;
    };
    scans: { landing: Scan; creative: Scan };
  };
  range_days: number;
  metrics: {
    serves: number;
    views: number;
    viewability_pct: number;
    uncharged: number;
    reach: number;
    frequency: number;
    clicks: number;
    ctr_pct: number;
    conversions: number;
    cvr_pct: number;
    revenue_cents: number;
    ecpm_cents: number;
    creator_payout_cents: number;
    rewarded_completions: number;
    reward_payout_cents: number;
    signed_in_serves: number;
    signed_in_pct: number;
    period: { serves: number; views: number; reach: number; clicks: number; conversions: number; revenue_cents: number };
    pacing: {
      budget_cents: number;
      spent_cents: number;
      remaining_cents: number;
      refunded_cents: number;
      flight_progress_pct: number;
      expected_spend_cents: number;
      ahead_of_pace_cents: number;
      ahead_of_pace_pct: number;
      burn_per_day_cents: number;
    };
  };
  series: { dates: string[]; serves: number[]; views: number[]; spend_cents: number[]; clicks: number[]; conversions: number[] };
  variants: Array<{
    id: string;
    creative_type: string;
    creative_url: string;
    duration_ms: number;
    headline: string;
    cta_text: string;
    status: string;
    base: number;
    impressions: number;
    views: number;
    clicks: number;
    ctr_pct: number;
  }>;
  invoices: Array<{
    id: string;
    amount_cents: number;
    currency: string;
    fx_rate: number;
    business_name: string;
    tax_id: string;
    country: string;
    issued_at: number;
  }>;
  placements: Array<{ post_id: string; author_username: string; serves: number; views: number }>;
  audience: { gender: Array<{ label: string; serves: number }>; age_bands: Array<{ label: string; serves: number }> };
  recent_serves: Array<{
    id: string;
    created_at: number;
    charged: boolean;
    price_cents: number;
    cost_cents: number;
    creator_share_cents: number;
    creative_id: string;
    rewarded: boolean;
    reward_cents: number;
    post_id: string;
    signed_in: boolean;
  }>;
  audit: Array<{ action: string; details: string; created_at: number; actor: string }>;
};

const STATUS_CLS: Record<string, string> = {
  active: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  pending: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  paused: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  rejected: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  draft: "bg-zinc-500/15 text-zinc-500",
  ended: "bg-zinc-500/15 text-zinc-500",
};

/** Milliseconds as m:ss, the way the rest of the console shows a length. */
function mmss(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function Chip({ label, value, tone }: { label: string; value: ReactNode; tone?: "bad" }) {
  const bad = tone === "bad";
  return (
    <div
      className={
        bad
          ? "rounded-lg border border-rose-400/60 bg-rose-500/10 px-2 py-1"
          : "rounded-lg border border-zinc-200/80 bg-zinc-50/60 px-2 py-1 dark:border-zinc-800/80 dark:bg-zinc-900/40"
      }
    >
      <span className={`text-[9px] uppercase tracking-wide ${bad ? "text-rose-500" : SUBTLE}`}>{label}</span>
      <div className={`text-[11px] font-bold break-all ${bad ? "text-rose-500" : ""}`}>{value || "—"}</div>
    </div>
  );
}

function ScanView({ title, scan }: { title: string; scan: Scan }) {
  if (!scan) return <Chip label={title} value="not scanned" />;
  const entries = Object.entries(scan).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (entries.length === 0) return <Chip label={title} value="scanned — no findings" />;
  return (
    <div className="rounded-lg border border-zinc-200/80 bg-zinc-50/60 px-2 py-1 dark:border-zinc-800/80 dark:bg-zinc-900/40">
      <span className={`text-[9px] uppercase tracking-wide ${SUBTLE}`}>{title}</span>
      <div className="mt-0.5 space-y-0.5">
        {entries.slice(0, 8).map(([k, v]) => (
          <div key={k} className="text-[10px] flex gap-1.5">
            <span className={`${SUBTLE} shrink-0`}>{k.replace(/_/g, " ")}:</span>
            <span className="font-semibold break-all">{typeof v === "object" ? JSON.stringify(v) : String(v)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AdminCampaignDrilldown({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [auto, setAuto] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/ads/${encodeURIComponent(campaignId)}?days=${days}`, { cache: "no-store" });
      const json = (await res.json()) as { error?: string } & Partial<Report>;
      if (!res.ok) {
        setError(String(json.error || `HTTP ${res.status}`));
        setData(null);
      } else {
        setError("");
        setData(json as Report);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [campaignId, days]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [auto, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const c = data?.campaign;
  const m = data?.metrics;
  const s = data?.series;
  const t = c?.targeting;
  const pac = m?.pacing;
  const freeDelivery = c?.payment_mode === "free";
  const genderTotal = (data?.audience.gender || []).reduce((a, r) => a + r.serves, 0);
  const ageTotal = (data?.audience.age_bands || []).reduce((a, r) => a + r.serves, 0);
  const paceOff = pac ? pac.spent_cents - pac.expected_spend_cents : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Campaign drill-down"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="h-full w-full max-w-3xl overflow-y-auto bg-zinc-100 p-3 space-y-3 dark:bg-zinc-950 sm:p-4">
        {/* Sticky header with range controls */}
        <div className={`${CARD} sticky top-0 z-10 p-3 space-y-2`}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={`text-[10px] uppercase tracking-wide ${SUBTLE}`}>Campaign drill-down</div>
              <h2 className="text-sm font-black truncate">{c?.advertiser_name || (loading ? "Loading…" : "Unknown campaign")}</h2>
              {c && (
                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                  <span className={`text-[9px] uppercase rounded px-1.5 py-0.5 font-bold ${STATUS_CLS[c.status] || "bg-zinc-500/15 text-zinc-500"}`}>
                    {c.status === "pending" ? "in review" : c.status}
                  </span>
                  <span className="text-[9px] uppercase bg-zinc-500/15 text-zinc-500 rounded px-1.5 py-0.5 font-bold">{c.format.replace(/_/g, " ")}</span>
                  {c.payment_mode !== "standard" && (
                    <span className={`text-[9px] uppercase rounded px-1.5 py-0.5 font-bold ${c.payment_mode === "paid" ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"}`}>
                      {c.payment_mode}
                    </span>
                  )}
                  {c.owner_username && <span className="text-[9px] rounded px-1.5 py-0.5 font-bold bg-sky-500/15 text-sky-600 dark:text-sky-400">by @{c.owner_username}</span>}
                  {c.owner_kyb_status && <span className="text-[9px] rounded px-1.5 py-0.5 font-bold bg-violet-500/15 text-violet-600 dark:text-violet-400">KYB {c.owner_kyb_status}</span>}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="flex rounded-lg border border-zinc-300 dark:border-zinc-700 overflow-hidden">
                {[7, 30, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDays(d)}
                    className={`px-2 py-1 text-[10px] font-bold ${days === d ? "bg-emerald-500 text-zinc-950" : "text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"}`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void load()}
                className="rounded-lg border border-zinc-300 px-2 py-1 text-[10px] font-bold text-zinc-600 hover:bg-white dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                {loading ? "…" : "Refresh"}
              </button>
              <button
                type="button"
                onClick={() => setAuto((v) => !v)}
                title="Auto-refresh every 60 seconds"
                className={`rounded-lg border px-2 py-1 text-[10px] font-bold ${auto ? "border-emerald-500 bg-emerald-500 text-zinc-950" : "border-zinc-300 text-zinc-600 hover:bg-white dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"}`}
              >
                Auto
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drill-down"
                className="rounded-lg border border-zinc-300 px-2 py-1 text-[10px] font-bold text-zinc-600 hover:bg-white dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                ✕
              </button>
            </div>
          </div>
          {error && <p className="text-[11px] font-bold text-rose-500">{error}</p>}
          {!error && data && m && <p className={`text-[10px] ${SUBTLE}`}>Last {days} days · all-time totals labelled “life” · updated {ago(c?.updated_at)}</p>}
        </div>

        {data && c && m && s && (
          <>
            {/* Delivery + quality */}
            <Section title="Delivery & quality">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Kpi label="Serves (life)" value={compact(m.serves)} hint={`${compact(m.period.serves)} in ${days}d`} />
                <Kpi
                  label="Monetized views"
                  value={compact(m.views)}
                  hint={`${compact(m.period.views)} in ${days}d`}
                  tone={m.uncharged > 0 ? "warn" : "good"}
                />
                <Kpi label="Viewability" value={pct1(m.viewability_pct)} hint={`${compact(m.uncharged)} uncharged serves`} tone={m.viewability_pct < 50 ? "bad" : "good"} />
                <Kpi label="eCPM" value={usd(m.ecpm_cents)} hint={`per 1,000 serves`} />
                <Kpi label="Reach (life)" value={compact(m.reach)} hint={`${compact(m.period.reach)} in ${days}d`} />
                <Kpi label="Frequency" value={m.frequency.toFixed(2)} hint="serves per unique viewer" tone={m.frequency > 5 ? "warn" : "default"} />
                <Kpi label="Clicks" value={compact(m.clicks)} hint={`${compact(m.period.clicks)} in ${days}d`} />
                <Kpi label="CTR" value={pct1(m.ctr_pct)} hint="clicks ÷ monetized views" tone={m.ctr_pct < 0.5 ? "warn" : "good"} />
                <Kpi label="Conversions" value={compact(m.conversions)} hint={`${compact(m.period.conversions)} in ${days}d`} />
                <Kpi label="CVR" value={pct1(m.cvr_pct)} hint="conversions ÷ clicks" />
                <Kpi label="Ad revenue (life)" value={usd(m.revenue_cents)} hint={`${usd(m.period.revenue_cents)} in ${days}d`} tone="good" />
                <Kpi
                  label="Creator payouts"
                  value={usd(m.creator_payout_cents)}
                  hint={c.payment_mode === "free"
                    ? "Free campaign — no user payout"
                    : c.format === "sponsored_poll"
                    ? "Own poll post — no creator payout"
                    : `${c.creator_share_pct}% share`}
                />
                <Kpi label="Rewarded views" value={compact(m.rewarded_completions)} hint={`${usd(m.reward_payout_cents)} paid to viewers`} />
                <Kpi label="Signed-in serves" value={pct1(m.signed_in_pct)} hint={`${compact(m.signed_in_serves)} attributable`} />
              </div>
            </Section>

            {/* Budget pacing */}
            {pac && (
              <Section title="Budget & pacing">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <Kpi label={freeDelivery ? "Delivery cap" : "Budget"} value={usd(pac.budget_cents)} hint={`${usd(c.cpv_cents)} per view`} />
                  <Kpi
                    label={freeDelivery ? "Delivered" : "Spent"}
                    value={usd(pac.spent_cents)}
                    hint={`${usd(pac.remaining_cents)} ${freeDelivery ? "cap" : "budget"} left`}
                    tone={pac.remaining_cents <= 0 ? "bad" : "default"}
                  />
                  {!freeDelivery && <Kpi label="Refunded" value={usd(pac.refunded_cents)} hint="returned to advertiser" tone={pac.refunded_cents > 0 ? "warn" : "default"} />}
                  <Kpi label={freeDelivery ? "Delivery / day" : "Burn / day"} value={usd(pac.burn_per_day_cents)} hint="over the selected range" />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px]">
                    <span className={SUBTLE}>Flight progress</span>
                    <span className="font-bold tabular-nums">{pct1(pac.flight_progress_pct)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div className="h-full rounded-full bg-sky-500" style={{ width: `${Math.min(100, Math.max(0, pac.flight_progress_pct))}%` }} />
                  </div>
                  <div className="flex justify-between text-[10px]">
                    <span className={SUBTLE}>{freeDelivery ? "Delivery cap used" : "Budget consumed"}</span>
                    <span className="font-bold tabular-nums">
                      {pct1(pac.budget_cents > 0 ? (pac.spent_cents / pac.budget_cents) * 100 : 0)}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, pac.budget_cents > 0 ? (pac.spent_cents / pac.budget_cents) * 100 : 0)}%` }}
                    />
                  </div>
                </div>
                <p className={`text-[11px] font-bold ${Math.abs(paceOff) < 1 ? SUBTLE : paceOff > 0 ? "text-amber-500" : "text-emerald-500"}`}>
                  {Math.abs(paceOff) < 1
                    ? freeDelivery ? "On pace — delivery matches the linear flight schedule." : "On pace — spend matches the linear flight schedule."
                    : paceOff > 0
                    ? `Ahead of ${freeDelivery ? "delivery" : "spend"} pace by ${usd(paceOff)} (${pac.ahead_of_pace_pct.toFixed(0)}%) — may exhaust the ${freeDelivery ? "delivery cap" : "budget"} before the flight ends.`
                    : `Behind pace by ${usd(-paceOff)} (${Math.abs(pac.ahead_of_pace_pct).toFixed(0)}%) — ${freeDelivery ? "the delivery cap" : "the budget"} is unlikely to be fully delivered.`}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  <Chip label="Flight start" value={stamp(c.starts_at || c.created_at)} />
                  <Chip label="Flight end" value={c.ends_at ? stamp(c.ends_at) : "open-ended"} />
                  <Chip label="Dayparting" value={c.active_hours ? `${c.active_hours} UTC` : "24 hours"} />
                  <Chip label="Created" value={stamp(c.created_at)} />
                </div>
              </Section>
            )}

            {/* Daily series */}
            <Section title={`Daily series (${days}d)`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Serves & monetized views</div>
                  <BarChart series={s.serves} labels={s.dates} height={56} color="#6366f1" />
                  <BarChart series={s.views} labels={s.dates} height={56} color="#10b981" />
                </div>
                <div className="space-y-1">
                  <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>{freeDelivery ? "Paid spend" : "Spend"}</div>
                  <LineChart series={s.spend_cents} labels={s.dates} height={56} color="#10b981" />
                  <div className={`text-[10px] font-bold uppercase ${SUBTLE} pt-1`}>Clicks & conversions</div>
                  <BarChart series={s.clicks} labels={s.dates} height={44} color="#f59e0b" />
                  <BarChart series={s.conversions} labels={s.dates} height={44} color="#ec4899" />
                </div>
              </div>
            </Section>

            {/* Creative variants */}
            <Section title="Creative variants (A/B)">
              {data.variants.length === 0 ? (
                <p className={`text-[11px] ${SUBTLE}`}>
                  Single creative — no variants registered. The campaign serves its own creative on every impression.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {data.variants.map((v) => (
                    <div key={v.id} className="rounded-lg border border-zinc-200/80 p-2 text-[11px] dark:border-zinc-800/80">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold truncate max-w-[40%]">{v.headline || v.id}</span>
                        <span className="text-[9px] uppercase bg-zinc-500/15 text-zinc-500 rounded px-1.5 py-0.5 font-bold">{v.creative_type}</span>
                        {v.duration_ms > 0 && (
                          <span className="text-[9px] bg-zinc-500/10 text-zinc-500 rounded px-1.5 py-0.5 font-bold">{mmss(v.duration_ms)}</span>
                        )}
                        {v.base > 0 && <span className="text-[9px] uppercase bg-sky-500/15 text-sky-500 rounded px-1.5 py-0.5 font-bold">base</span>}
                        {v.status === "winner" && <span className="text-[9px] uppercase bg-emerald-500/15 text-emerald-500 rounded px-1.5 py-0.5 font-bold">winner</span>}
                        {v.status !== "active" && v.status !== "winner" && (
                          <span className="text-[9px] uppercase bg-zinc-500/15 text-zinc-500 rounded px-1.5 py-0.5 font-bold">{v.status}</span>
                        )}
                      </div>
                      <div className={`mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] ${SUBTLE} tabular-nums`}>
                        <span>{compact(v.impressions)} serves</span>
                        <span>{compact(v.views)} views</span>
                        <span>{compact(v.clicks)} clicks</span>
                        <span className="font-bold text-zinc-700 dark:text-zinc-300">{pct1(v.ctr_pct)} CTR</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            {/* Targeting in force */}
            {t && (
              <Section title="Targeting in force">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  <Chip label="Locations" value={t.locations ? t.locations.split(",").join(", ") : "everywhere"} />
                  <Chip label="Gender" value={t.gender || "any"} />
                  <Chip label="Age range" value={t.age_min || t.age_max ? `${t.age_min || 0}–${t.age_max || 99}` : "any"} />
                  <Chip label="Audience" value={t.audience} />
                  <Chip label="Segment" value={t.segment || "none"} />
                  <Chip label="Interests" value={t.interests.length > 0 ? t.interests.map((i) => i.label).join(", ") : "untargeted"} />
                  <Chip label="Price per view" value={usd(c.cpv_cents)} />
                  <Chip label="Creator share" value={`${c.creator_share_pct}%`} />
                </div>
                <ScanView title="Landing scan" scan={data.campaign.scans.landing} />
                <ScanView title="Creative scan" scan={data.campaign.scans.creative} />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <Chip label="Creative" value={c.creative_url ? `${c.creative_type} → ${c.creative_url}` : "none"} />
                  {maxAdSecondsFor(c.creative_type) !== null && (
                    <Chip
                      label="Length"
                      value={
                        c.creative_duration_ms > 0
                          ? `${mmss(c.creative_duration_ms)} (cap ${maxAdSecondsFor(c.creative_type)}s)`
                          : "not measured"
                      }
                      tone={
                        c.creative_duration_ms > 0 &&
                        Math.ceil(c.creative_duration_ms / 1000) > (maxAdSecondsFor(c.creative_type) ?? 0)
                          ? "bad"
                          : undefined
                      }
                    />
                  )}
                  <Chip label="Call to action" value={c.cta_url ? `${c.cta_text || "Visit"} → ${c.cta_url}` : "no landing page"} />
                  <Chip label="Headline" value={c.headline || "—"} />
                  <Chip label="Advertiser contact" value={c.contact || "—"} />
                </div>
                {c.rejection_reason && (
                  <p className="text-[11px] font-bold text-rose-500">Policy rejection: {c.rejection_reason}</p>
                )}
              </Section>
            )}

            {/* Audience (aggregated only) */}
            <Section title="Audience (aggregated)" right={<span className={`text-[9px] ${SUBTLE}`}>grouped counts — no viewer identifiers</span>}>
              {genderTotal === 0 && ageTotal === 0 ? (
                <p className={`text-[11px] ${SUBTLE}`}>
                  No signed-in serves yet, so there is nothing to profile. Anonymous viewers are counted in reach but never attributed.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Gender</div>
                    {(data.audience.gender || []).map((g) => (
                      <ShareBar key={g.label} label={g.label} value={g.serves} total={genderTotal} />
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Age band</div>
                    {(data.audience.age_bands || []).map((a) => (
                      <ShareBar key={a.label} label={a.label} value={a.serves} total={ageTotal} />
                    ))}
                  </div>
                </div>
              )}
            </Section>

            {/* Placements */}
            <Section title="Top placements">
              {data.placements.length === 0 ? (
                <p className={`text-[11px] ${SUBTLE}`}>No creator placements recorded — serves so far were on non-post surfaces.</p>
              ) : (
                <div className="space-y-1">
                  {data.placements.map((p) => (
                    <div key={p.post_id} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate">
                        {p.author_username ? `@${p.author_username}` : "post"} <span className={`${SUBTLE} text-[10px]`}>{p.post_id}</span>
                      </span>
                      <span className={`${SUBTLE} tabular-nums shrink-0`}>
                        {compact(p.serves)} serves · {compact(p.views)} views
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            {/* Billing */}
            <Section title="Invoices & billing">
              {data.invoices.length === 0 ? (
                <p className={`text-[11px] ${SUBTLE}`}>No invoices issued for this campaign (self-serve top-ups only).</p>
              ) : (
                <div className="space-y-1">
                  {data.invoices.map((v) => (
                    <div key={v.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate">
                        {v.business_name || "—"} <span className={`${SUBTLE} text-[10px]`}>{v.country || "—"}</span>
                      </span>
                      <span className="tabular-nums shrink-0 font-bold">
                        {(v.amount_cents / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} {v.currency}
                        <span className={`${SUBTLE} font-normal`}> · {stamp(v.issued_at)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            {/* Recent serves */}
            <Section title="Most recent serves">
              {data.recent_serves.length === 0 ? (
                <p className={`text-[11px] ${SUBTLE}`}>Nothing served yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[10px] tabular-nums">
                    <thead>
                      <tr className={`${SUBTLE} text-left`}>
                        <th className="py-1 pr-2 font-bold">When</th>
                        <th className="py-1 pr-2 font-bold">Charged</th>
                        <th className="py-1 pr-2 font-bold">Price</th>
                        <th className="py-1 pr-2 font-bold">Cost</th>
                        <th className="py-1 pr-2 font-bold">Creator</th>
                        <th className="py-1 pr-2 font-bold">Variant</th>
                        <th className="py-1 font-bold">Flags</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent_serves.map((r) => (
                        <tr key={r.id} className="border-t border-zinc-200/70 dark:border-zinc-800/70">
                          <td className="py-1 pr-2">{stamp(r.created_at)}</td>
                          <td className={`py-1 pr-2 font-bold ${r.charged ? "text-emerald-500" : "text-zinc-400"}`}>{r.charged ? "yes" : "no"}</td>
                          <td className="py-1 pr-2">{usd(r.price_cents)}</td>
                          <td className="py-1 pr-2">{usd(r.cost_cents)}</td>
                          <td className="py-1 pr-2">{usd(r.creator_share_cents)}</td>
                          <td className="py-1 pr-2 truncate max-w-[7rem]">{r.creative_id || "—"}</td>
                          <td className="py-1">
                            {r.rewarded && <span className="mr-1 rounded bg-emerald-500/15 px-1 py-0.5 text-emerald-500 font-bold">reward {usd(r.reward_cents)}</span>}
                            {r.signed_in && <span className="rounded bg-sky-500/15 px-1 py-0.5 text-sky-500 font-bold">signed in</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            {/* Audit */}
            <Section title="Audit trail">
              {data.audit.length === 0 ? (
                <p className={`text-[11px] ${SUBTLE}`}>No admin actions recorded against this campaign.</p>
              ) : (
                <div className="space-y-1">
                  {data.audit.map((a, i) => (
                    <div key={`${a.created_at}-${i}`} className="flex items-baseline justify-between gap-2 text-[10px]">
                      <span className="truncate">
                        <span className="font-bold">{a.action}</span> <span className={SUBTLE}>by @{a.actor}</span>
                        {a.details ? <span className={SUBTLE}> — {a.details}</span> : null}
                      </span>
                      <span className={`${SUBTLE} shrink-0`}>{stamp(a.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </>
        )}

        {!data && !error && loading && <p className={`text-[11px] ${SUBTLE} p-3`}>Loading campaign report…</p>}
      </div>
    </div>
  );
}
