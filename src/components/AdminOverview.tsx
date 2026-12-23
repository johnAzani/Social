"use client";

/**
 * Admin console — Overview tab.
 *
 * An operations-grade view of the whole platform in one pull: KPIs with
 * period-over-period deltas, daily time series, retention, money movement, ad
 * operations (viewability, eCPM, fill quality), trust & safety SLAs, platform
 * health with queue aging, top lists and the audit trail. Everything is read-only
 * here; actions live in the Console tab.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { CARD, SUBTLE, ago, compact, hours, pct1, usd, BarChart, Delta, Kpi, LineChart, MixList, Section } from "./AdminUi";

type Queue = {
  name: string;
  depth: number;
  amount_cents: number;
  oldest_hours: number;
  severity: "clear" | "ok" | "warn" | "critical";
};

type CfSnapshot = {
  user_id: string;
  username: string;
  display_name: string;
  updated_at: number;
  properties: Record<string, unknown>;
};

type CfSnapshotPage = {
  page: number;
  page_size: number;
  total: number;
  rows: CfSnapshot[];
};

type Overview = {
  generated_at: number;
  range_days: number;
  kpis: Record<string, unknown> & { transactions_by_type?: Array<Record<string, unknown>> };
  series: {
    dates: string[];
    signups: number[];
    active_users: number[];
    posts: number[];
    revenue_cents: number[];
    ad_views: number[];
    reports: number[];
    errors: number[];
  };
  health: {
    runtime: string;
    media: string;
    db_ok: boolean;
    db_error: string;
    media_ok: boolean;
    telegram_configured: boolean;
    last_backup: { channel: string; status: string; summary: string; created_at: number } | null;
    backups: Array<{ id: string; channel: string; status: string; summary: string; created_at: number }>;
    queues: Queue[];
    sla: { warn_hours: number; critical_hours: number };
  };
  top: {
    errors: Array<{ id: string; source: string; message: string; path: string; hits: number; status: string; last_seen_at: number }>;
    creators: Array<{ username: string; display_name: string; earned: number; payouts: number }>;
    campaigns: Array<{ id: string; advertiser_name: string; format: string; status: string; budget_cents: number; spent_cents: number; views: number; clicks: number }>;
    countries: Array<{ code: string; users: number }>;
    regions: Array<{ label: string; users: number }>;
    cities: Array<{ label: string; users: number }>;
    devices: Array<{ label: string; users: number }>;
    browsers: Array<{ label: string; users: number }>;
    deviceKinds: Array<{ label: string; users: number }>;
    appModes: Array<{ label: string; users: number }>;
    communities: Array<{ label: string; users: number }>;
    telemetry: { users: number; precise: number; freshest: number };
  };
  audit: Array<{ id: string; actor: string; action: string; target_type: string; target_id: string; details: string; created_at: number }>;
  config: Record<string, unknown>;
};

const SEV_CLS: Record<Queue["severity"], string> = {
  clear: "bg-zinc-500/15 text-zinc-500",
  ok: "bg-emerald-500/15 text-emerald-500",
  warn: "bg-amber-500/15 text-amber-500",
  critical: "bg-rose-500/15 text-rose-500",
};

export default function AdminOverview({
  onOpenConsole,
  onOpenCampaign,
}: {
  onOpenConsole?: () => void;
  onOpenCampaign?: (campaignId: string) => void;
}) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [auto, setAuto] = useState(false);
  const [auditFilter, setAuditFilter] = useState("");
  const [cfSnapshotsOpen, setCfSnapshotsOpen] = useState(false);
  const [cfSnapshotsPage, setCfSnapshotsPage] = useState(0);
  const [cfSnapshots, setCfSnapshots] = useState<CfSnapshotPage | null>(null);
  const [cfSnapshotsLoading, setCfSnapshotsLoading] = useState(false);
  const [cfSnapshotsError, setCfSnapshotsError] = useState("");

  const loadCfSnapshots = useCallback(async (page: number) => {
    setCfSnapshotsLoading(true);
    setCfSnapshotsError("");
    try {
      const res = await fetch(`/api/admin/telemetry/cf?page=${page}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`${res.status}`);
      setCfSnapshots((await res.json()) as CfSnapshotPage);
    } catch (e) {
      setCfSnapshotsError(e instanceof Error ? e.message : "Could not load Cloudflare request data");
    } finally {
      setCfSnapshotsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (cfSnapshotsOpen) void loadCfSnapshots(cfSnapshotsPage);
  }, [cfSnapshotsOpen, cfSnapshotsPage, loadCfSnapshots]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/overview?days=${days}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`${res.status}`);
      setData((await res.json()) as Overview);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the overview");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [auto, load]);

  const k = data?.kpis || ({} as Overview["kpis"]);
  const num = (key: string) => Number((k as Record<string, unknown>)[key] || 0);

  const criticalQueues = useMemo(
    () => (data?.health.queues || []).filter((q) => q.severity === "critical" || q.severity === "warn"),
    [data]
  );

  const exportCsv = () => {
    if (!data) return;
    const rows: string[] = ["metric,value"];
    for (const [key, val] of Object.entries(data.kpis)) {
      if (Array.isArray(val)) continue;
      rows.push(`${key},"${String(val).replace(/"/g, '""')}"`);
    }
    rows.push("");
    rows.push(`date,signups,active_users,posts,revenue_usd,ad_views,reports,errors`);
    data.series.dates.forEach((d, i) => {
      rows.push(
        [
          d,
          data.series.signups[i],
          data.series.active_users[i],
          data.series.posts[i],
          (data.series.revenue_cents[i] / 100).toFixed(2),
          data.series.ad_views[i],
          data.series.reports[i],
          data.series.errors[i],
        ].join(",")
      );
    });
    const blob = new Blob([rows.join("\n") + "\n"], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `elsku-admin-overview-${data.range_days}d-${new Date(data.generated_at).toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const audit = (data?.audit || []).filter((a) => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return true;
    return `${a.actor} ${a.action} ${a.target_type} ${a.details}`.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-3.5">
      {/* Console header */}
      <div className={`${CARD} p-3.5 space-y-2 shadow-sm`}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <h2 className="text-sm font-black flex items-center gap-2">
              Platform overview
              {loading && <span className={`text-[10px] font-semibold ${SUBTLE}`}>loading…</span>}
            </h2>
            <p className={`text-[11px] ${SUBTLE}`}>
              {data ? `Last ${data.range_days} days · updated ${ago(data.generated_at)}` : "Aggregated live from the platform database"}
              {data && !data.health.db_ok && <span className="text-rose-500 font-bold"> · database error</span>}
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex rounded-lg border border-zinc-300 dark:border-zinc-700 overflow-hidden text-[11px] font-bold">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={`px-2.5 py-1.5 ${days === d ? "bg-emerald-500 text-zinc-950" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"}`}
                >
                  {d}d
                </button>
              ))}
            </div>
            <label className={`flex items-center gap-1 text-[10px] font-bold ${SUBTLE} cursor-pointer`}>
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-emerald-500" />
              Auto 60s
            </label>
            <button
              onClick={() => void load()}
              className="rounded-lg border border-zinc-300 px-2.5 py-1.5 text-[11px] font-bold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              ↻ Refresh
            </button>
            <button
              onClick={exportCsv}
              disabled={!data}
              className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-[11px] font-black text-zinc-950 disabled:opacity-50"
            >
              Export CSV
            </button>
          </div>
        </div>

        {error && (
          <p className="text-[11px] font-semibold text-rose-500">
            Could not load the overview ({error}). Is this account still an admin?
          </p>
        )}

        {criticalQueues.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {criticalQueues.map((q) => (
              <span
                key={q.name}
                className={`rounded-lg px-2 py-1 text-[10px] font-bold ${SEV_CLS[q.severity]}`}
                title={`${q.depth} waiting · oldest ${hours(q.oldest_hours)}`}
              >
                {q.severity === "critical" ? "⛔" : "⚠"} {q.name}: {q.depth}
                {q.oldest_hours > 0 ? ` · oldest ${hours(q.oldest_hours)}` : ""}
              </span>
            ))}
          </div>
        )}
      </div>

      {!data ? (
        <div className={`${CARD} p-8 text-center text-xs ${SUBTLE}`}>
          {loading ? "Crunching the whole platform…" : error || "No data"}
        </div>
      ) : (
        <>
          {/* Audience */}
          <Section title="Audience & retention">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <Kpi label="Users" value={compact(num("users_total"))} hint={`${compact(num("users_new"))} new this period`} delta={num("users_new_delta_pct")} />
              <Kpi label="DAU" value={compact(num("dau"))} hint={`WAU ${compact(num("wau"))} · MAU ${compact(num("mau"))}`} />
              <Kpi
                label="D1 retention"
                value={pct1(num("d1_retention_pct"))}
                hint={`cohort ${compact(num("d1_pool"))} accounts`}
                tone={num("d1_retention_pct") >= 25 ? "good" : num("d1_retention_pct") > 0 ? "warn" : "default"}
              />
              <Kpi
                label="D7 retention"
                value={pct1(num("d7_retention_pct"))}
                hint={`cohort ${compact(num("d7_pool"))} accounts`}
                tone={num("d7_retention_pct") >= 15 ? "good" : num("d7_retention_pct") > 0 ? "warn" : "default"}
              />
              <Kpi label="Pro badges" value={compact(num("users_pro"))} hint={`${compact(num("users_verified"))} verified`} />
              <Kpi
                label="Ad consent"
                value={pct1(num("users_total") > 0 ? (num("users_ad_consented") / num("users_total")) * 100 : 0)}
                hint={`${compact(num("users_ad_consented"))} consented · ${compact(num("users_suspended"))} suspended`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Signups per day</div>
                <LineChart series={data.series.signups} labels={data.series.dates} />
              </div>
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Daily active (app opens)</div>
                <LineChart series={data.series.active_users} labels={data.series.dates} color="#38bdf8" />
              </div>
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Top countries</div>
                <div className="space-y-1 pt-1">
                  {data.top.countries.map((c) => (
                    <div key={c.code} className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold">{c.code}</span>
                      <span className={SUBTLE}>{compact(c.users)}</span>
                    </div>
                  ))}
                  {data.top.countries.length === 0 && <p className={`text-[11px] ${SUBTLE}`}>No country data yet.</p>}
                </div>
              </div>
              <MixList title="Regions" rows={data.top.regions} empty="No region data yet." subtle={SUBTLE} />
              <MixList title="Cities" rows={data.top.cities} empty="No city data yet." subtle={SUBTLE} />
              <MixList title="Devices" rows={data.top.devices} empty="No device data yet." subtle={SUBTLE} />
              <MixList title="Browsers" rows={data.top.browsers} empty="No browser data yet." subtle={SUBTLE} />
              <MixList title="Form factor" rows={data.top.deviceKinds} empty="No device data yet." subtle={SUBTLE} />
              <MixList title="App mode" rows={data.top.appModes} empty="No device data yet." subtle={SUBTLE} />
              <MixList title="Communities by members" rows={data.top.communities} empty="No communities yet." subtle={SUBTLE} />
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Telemetry</div>
                <p className={`text-[11px] pt-1 ${SUBTLE}`}>
                  {compact(data.top.telemetry.users)} device{data.top.telemetry.users === 1 ? "" : "s"} reported ·{" "}
                  {compact(data.top.telemetry.precise)} browser-GPS position{data.top.telemetry.precise === 1 ? "" : "s"} stored
                  {data.top.telemetry.precise > 0 ? " (consent given in Settings)" : ""}
                </p>
              </div>
              <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Full Cloudflare request.cf snapshots</div>
                    <p className={`text-[11px] pt-1 ${SUBTLE}`}>
                      Every serializable property Cloudflare supplies, including approximate IP-derived coordinates and
                      optional network, bot-management, TLS and fingerprint metadata. Latest snapshot per account; this
                      is separate from the browser-GPS opt-in.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={cfSnapshotsOpen}
                    onClick={() => setCfSnapshotsOpen((open) => !open)}
                    className="shrink-0 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-[11px] font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    {cfSnapshotsOpen ? "Hide fields" : "Load fields"}
                  </button>
                </div>
                {cfSnapshotsOpen && (
                  <div className="space-y-2">
                    {cfSnapshotsLoading && <p className={`text-[11px] ${SUBTLE}`}>Loading request.cf snapshots…</p>}
                    {cfSnapshotsError && <p className="text-[11px] text-rose-500">Could not load request.cf data ({cfSnapshotsError}).</p>}
                    {cfSnapshots && (
                      <>
                        <div className="space-y-2">
                          {cfSnapshots.rows.map((row) => (
                            <details key={row.user_id} className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-2">
                              <summary className="cursor-pointer text-[11px] font-semibold">
                                {row.display_name || row.username} · @{row.username} · {ago(row.updated_at)}
                              </summary>
                              <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-zinc-100 dark:bg-zinc-950 p-2 text-[10px] leading-relaxed">
                                {JSON.stringify(row.properties, null, 2)}
                              </pre>
                            </details>
                          ))}
                          {cfSnapshots.rows.length === 0 && <p className={`text-[11px] ${SUBTLE}`}>No request.cf snapshots have been recorded.</p>}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-[10px] ${SUBTLE}`}>
                            Page {cfSnapshots.page + 1} of {Math.max(1, Math.ceil(cfSnapshots.total / cfSnapshots.page_size))} · {compact(cfSnapshots.total)} accounts
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              disabled={cfSnapshotsPage <= 0 || cfSnapshotsLoading}
                              onClick={() => setCfSnapshotsPage((page) => Math.max(0, page - 1))}
                              className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1 text-[10px] disabled:opacity-40"
                            >
                              Previous
                            </button>
                            <button
                              type="button"
                              disabled={cfSnapshotsPage + 1 >= Math.ceil(cfSnapshots.total / cfSnapshots.page_size) || cfSnapshotsLoading}
                              onClick={() => setCfSnapshotsPage((page) => page + 1)}
                              className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-2 py-1 text-[10px] disabled:opacity-40"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </Section>

          {/* Engagement */}
          <Section title="Engagement">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <Kpi label="Posts" value={compact(num("posts"))} hint={`${compact(num("posts_total"))} all-time`} delta={num("posts_delta_pct")} />
              <Kpi label="Comments" value={compact(num("comments"))} />
              <Kpi label="Likes" value={compact(num("likes"))} />
              <Kpi label="Messages" value={compact(num("messages"))} />
              <Kpi label="Stories" value={compact(num("stories"))} hint={`${compact(num("story_views"))} views`} />
              <Kpi label="Communities" value={compact(num("communities"))} />
            </div>
            <div className="pt-1">
              <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Posts per day</div>
              <BarChart series={data.series.posts} labels={data.series.dates} color="#8b5cf6" />
            </div>
          </Section>

          {/* Money */}
          <Section title="Money movement">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <Kpi label="Gross inflow" value={usd(num("revenue_cents"))} hint="funding, Pro, boosts, ad spend, store" delta={num("revenue_delta_pct")} tone="good" />
              <Kpi label="Platform fees" value={usd(num("platform_fee_cents"))} tone="good" />
              <Kpi label="Creator payouts" value={usd(num("creator_payout_cents"))} hint="ad share + tips + store" />
              <Kpi label="Rewarded-ad payouts" value={usd(num("rewards_paid_cents"))} hint={`${compact(num("ad_rewarded_completions"))} completions`} />
              <Kpi label="Refunds" value={usd(num("refunds_cents"))} tone={num("refunds_cents") > 0 ? "warn" : "default"} />
              <Kpi
                label="Withdrawals pending"
                value={compact(num("withdrawals_pending"))}
                hint={`${usd(num("withdrawals_pending_cents"))} · ${compact(num("payments_held"))} held for review`}
                tone={num("withdrawals_pending") > 0 ? "warn" : "good"}
              />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Revenue per day</div>
                <BarChart series={data.series.revenue_cents} labels={data.series.dates} color="#10b981" />
              </div>
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE} mb-1`}>Completed transactions by type</div>
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  {(k.transactions_by_type || [])
                    .slice()
                    .sort((a, b) => Number(b.amount_cents || 0) - Number(a.amount_cents || 0))
                    .map((t) => (
                      <div key={String(t.type)} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold truncate">{String(t.type).replace(/_/g, " ")}</span>
                        <span className={`${SUBTLE} tabular-nums shrink-0`}>
                          {compact(t.count)} · {usd(t.amount_cents)}
                        </span>
                      </div>
                    ))}
                  {(k.transactions_by_type || []).length === 0 && (
                    <p className={`text-[11px] ${SUBTLE}`}>No completed transactions in this window.</p>
                  )}
                </div>
              </div>
            </div>
          </Section>

          {/* Ads operations */}
          <Section title="Elsku Ads operations">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <Kpi label="Ad revenue" value={usd(num("ad_revenue_cents"))} hint={`${compact(num("ads_live"))} live · ${compact(num("ads_pending_review"))} in review`} delta={num("ad_revenue_delta_pct")} tone="good" />
              <Kpi label="Viewability" value={pct1(num("ad_viewability_pct"))} hint={`${compact(num("ad_views"))} views / ${compact(num("ad_serves"))} serves`} tone={num("ad_viewability_pct") >= 50 ? "good" : "warn"} />
              <Kpi label="eCPM" value={usd(num("ad_ecpm_cents"))} hint="revenue per 1,000 serves" />
              <Kpi label="CTR" value={pct1(num("ad_ctr_pct"))} hint={`${compact(num("ad_clicks"))} clicks · ${compact(num("ad_conversions"))} conversions`} />
              <Kpi label="Reach" value={compact(num("ad_reach"))} hint={`frequency ${num("ad_frequency").toFixed(2)}`} />
              <Kpi label="Escrow held" value={usd(num("ad_escrow_held_cents"))} hint={`${usd(num("ad_spent_lifetime_cents"))} spent lifetime`} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <Kpi label="New campaigns" value={compact(num("ads_created"))} hint={`${compact(num("ads_rejected"))} refused by policy`} />
              <Kpi label="Invoices" value={compact(num("ad_invoices"))} hint={usd(num("ad_invoiced_cents"))} />
              <Kpi label="A/B variants" value={compact(num("ad_variants"))} hint={`${compact(num("ad_winners"))} promoted winners`} />
              <Kpi label="KYB pending" value={compact(num("kyb_pending"))} tone={num("kyb_pending") > 0 ? "warn" : "good"} />
              <Kpi label="Uncharged serves" value={compact(num("ad_uncharged"))} hint="never met the viewability bar" />
              <Kpi label="Rewarded completions" value={compact(num("ad_rewarded_completions"))} hint={`${usd(num("ad_reward_payout_cents"))} paid to viewers`} />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Verified ad views per day</div>
                <BarChart series={data.series.ad_views} labels={data.series.dates} color="#f59e0b" />
              </div>
              <div>
                <div className={`text-[10px] font-bold uppercase ${SUBTLE} mb-1`}>Top campaigns</div>
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  {data.top.campaigns.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold truncate">
                        {c.advertiser_name}
                        <span className={`${SUBTLE} font-normal`}> · {c.format.replace(/_/g, " ")} · {c.status}</span>
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className={`${SUBTLE} tabular-nums`}>
                          {usd(c.spent_cents)} / {usd(c.budget_cents)} · {compact(c.views)} views
                        </span>
                        {onOpenCampaign && (
                          <button
                            type="button"
                            title="Open the full campaign report"
                            onClick={() => onOpenCampaign(c.id)}
                            className="rounded-md border border-zinc-300 px-1.5 py-0.5 text-[9px] font-bold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                          >
                            Report ↗
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                  {data.top.campaigns.length === 0 && <p className={`text-[11px] ${SUBTLE}`}>No campaigns yet.</p>}
                </div>
              </div>
            </div>
          </Section>

          {/* Trust & safety + health */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <Section title="Trust & safety">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <Kpi
                  label="Open reports"
                  value={compact(num("open_reports"))}
                  hint={`oldest ${hours(num("oldest_report_hours"))}`}
                  tone={num("open_reports") === 0 ? "good" : num("oldest_report_hours") > 72 ? "bad" : "warn"}
                />
                <Kpi label="New reports" value={compact(num("new_reports"))} hint={`${compact(num("resolved_reports_total"))} resolved all-time`} />
                <Kpi
                  label="Open errors"
                  value={compact(num("open_errors"))}
                  hint={`${compact(num("error_hits_24h"))} hits in 24h`}
                  tone={num("open_errors") === 0 ? "good" : "warn"}
                />
                <Kpi label="New errors" value={compact(num("new_errors"))} invert />
                <Kpi label="User blocks" value={compact(num("blocks"))} />
                <Kpi label="Notifications" value={compact(num("notifications"))} />
              </div>
              <div className="pt-1">
                <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Reports vs errors per day</div>
                <BarChart series={data.series.reports} labels={data.series.dates} color="#f43f5e" />
                <BarChart series={data.series.errors} labels={data.series.dates} color="#fb923c" />
              </div>
              <div className={`text-[10px] font-bold uppercase ${SUBTLE} pt-1`}>Most-seen errors</div>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                {data.top.errors.map((e) => (
                  <div key={e.id} className="flex items-start justify-between gap-2 text-[11px]">
                    <span className="min-w-0">
                      <span className={`rounded px-1 py-0.5 text-[9px] font-bold uppercase mr-1 ${e.status === "open" ? "bg-rose-500/15 text-rose-500" : "bg-zinc-500/15 text-zinc-500"}`}>
                        {e.status}
                      </span>
                      <span className="font-semibold">{e.message.slice(0, 90)}</span>
                      <span className={`${SUBTLE} block truncate`}>
                        {e.source}
                        {e.path ? ` · ${e.path}` : ""} · {ago(e.last_seen_at)}
                      </span>
                    </span>
                    <span className={`${SUBTLE} tabular-nums shrink-0`}>{compact(e.hits)}×</span>
                  </div>
                ))}
                {data.top.errors.length === 0 && <p className={`text-[11px] ${SUBTLE}`}>No errors recorded. Clean sheet.</p>}
              </div>
            </Section>

            <Section title="Platform health & queues">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <Kpi label="Database" value={data.health.db_ok ? data.health.runtime : "error"} tone={data.health.db_ok ? "good" : "bad"} hint={data.health.db_error || "responding normally"} />
                <Kpi label="Media" value={data.health.media} tone={data.health.media_ok ? "good" : "bad"} />
                <Kpi label="Alerts channel" value={data.health.telegram_configured ? "Telegram on" : "not configured"} tone={data.health.telegram_configured ? "good" : "warn"} />
              </div>
              <div className={`text-[10px] font-bold uppercase ${SUBTLE} pt-1`}>
                Queues needing a human · warn at {data.health.sla.warn_hours}h, critical at {data.health.sla.critical_hours}h
              </div>
              <div className="space-y-1">
                {data.health.queues.map((q) => (
                  <div key={q.name} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase shrink-0 ${SEV_CLS[q.severity]}`}>{q.severity}</span>
                      <span className="font-semibold truncate">{q.name}</span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span className={`${SUBTLE} tabular-nums`}>
                        {compact(q.depth)}
                        {q.amount_cents > 0 ? ` · ${usd(q.amount_cents)}` : ""}
                        {q.oldest_hours > 0 ? ` · ${hours(q.oldest_hours)}` : ""}
                      </span>
                      {q.depth > 0 && onOpenConsole && (
                        <button
                          type="button"
                          onClick={onOpenConsole}
                          className="rounded-md border border-zinc-300 px-1.5 py-0.5 text-[9px] font-bold hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                        >
                          Open ↗
                        </button>
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <div className={`text-[10px] font-bold uppercase ${SUBTLE} pt-1`}>Backups</div>
              <div className="space-y-1">
                {data.health.backups.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold truncate">
                      {b.channel} <span className={SUBTLE}>· {b.status}</span>
                    </span>
                    <span className={`${SUBTLE} shrink-0`}>{ago(b.created_at)}</span>
                  </div>
                ))}
                {data.health.backups.length === 0 && <p className={`text-[11px] ${SUBTLE}`}>No backup recorded yet.</p>}
              </div>
              <div className={`text-[10px] font-bold uppercase ${SUBTLE} pt-1`}>Top earners this period</div>
              <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                {data.top.creators.map((c) => (
                  <div key={c.username} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold truncate">@{c.username}</span>
                    <span className={`${SUBTLE} tabular-nums shrink-0`}>
                      {usd(c.earned)} · {compact(c.payouts)} payouts
                    </span>
                  </div>
                ))}
                {data.top.creators.length === 0 && <p className={`text-[11px] ${SUBTLE}`}>No payouts in this window.</p>}
              </div>
            </Section>
          </div>

          {/* Audit trail */}
          <Section
            title="Audit trail"
            right={
              <input
                value={auditFilter}
                onChange={(e) => setAuditFilter(e.target.value)}
                placeholder="Filter by admin, action or detail…"
                className="px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-transparent text-[11px] w-56 dark:border-zinc-700"
              />
            }
          >
            <div className="max-h-72 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/70 pr-1">
              {audit.map((a) => (
                <div key={a.id} className="py-1.5 flex items-start justify-between gap-2 text-[11px]">
                  <div className="min-w-0">
                    <span className="font-bold">@{a.actor}</span>{" "}
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">{a.action}</span>
                    {a.target_type && <span className={SUBTLE}> · {a.target_type}{a.target_id ? ` ${a.target_id.slice(0, 18)}` : ""}</span>}
                    {a.details && <span className={`${SUBTLE} block truncate`}>{a.details}</span>}
                  </div>
                  <span className={`${SUBTLE} shrink-0 tabular-nums`}>{ago(a.created_at)}</span>
                </div>
              ))}
              {audit.length === 0 && <p className={`py-3 text-center text-[11px] ${SUBTLE}`}>No audit entries match.</p>}
            </div>
          </Section>

          {/* Platform configuration */}
          <Section title="Platform rules in force">
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(data.config).map(([key, val]) => (
                <span
                  key={key}
                  className="rounded-lg border border-zinc-300 px-2 py-1 text-[10px] font-semibold dark:border-zinc-700"
                >
                  <span className={SUBTLE}>{key.replace(/_/g, " ")}:</span>{" "}
                  {typeof val === "number" && String(key).includes("cents") ? usd(val) : String(val)}
                </span>
              ))}
            </div>
            <p className={`text-[10px] ${SUBTLE}`}>
              These limits are compiled into the platform (see src/lib/ads.ts, src/lib/ad-limits.ts and src/lib/ad-variants.ts). Changing one is a code change, not a toggle —
              that is deliberate: money-moving constants should ship with review.
            </p>
          </Section>
        </>
      )}
    </div>
  );
}
