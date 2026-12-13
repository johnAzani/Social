"use client";

/**
 * Admin console — Staff access (People → Staff access).
 *
 * How an owner gives an employee access, and how that access is inspected later:
 * pick a person, pick a preset, then adjust individual capabilities for that one
 * person. Everything here mirrors the server rules in src/lib/staff.ts, including
 * the four refusals — you cannot edit yourself, you cannot grant a capability you
 * do not hold, owners cannot be reduced, and the platform is never left without
 * somebody who can manage staff. The server is authoritative; this panel disables
 * and explains rather than letting someone discover the rule by being refused.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StaffAccess } from "./types";

type PermissionMeta = { id: string; group: string; label: string; hint: string };
type PresetMeta = { id: string; label: string; summary: string; permissions: string[] };
type StaffEntry = {
  user_id: string;
  username: string;
  display_name: string;
  email: string;
  avatar_url: string;
  account_role: string;
  is_suspended: boolean;
  preset: string;
  preset_label: string;
  preset_summary: string;
  perms_add: string[];
  perms_remove: string[];
  permissions: string[];
  note: string;
  granted_by: string;
  granted_at: number;
  updated_at: number;
  effective: string[];
};
type Candidate = {
  user_id: string;
  username: string;
  display_name: string;
  email: string;
  avatar_url: string;
  is_suspended: boolean;
  created_at: number;
};
type Directory = {
  catalog: { permissions: PermissionMeta[]; presets: PresetMeta[] };
  you: { user_id: string; username: string; is_owner: boolean; permissions: string[] };
  staff: StaffEntry[];
  owners: Array<{ user_id: string; username: string; display_name: string; is_suspended: boolean; permissions: string[] }>;
  candidates: Candidate[];
  managers: number;
  query: string;
};

const CARD = "rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/60";
const INPUT = "rounded-lg border border-zinc-300 bg-white px-2.5 py-2 text-xs outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-950";
const SUBTLE = "text-zinc-500 dark:text-zinc-400";
const BTN = "rounded-lg border border-zinc-300 px-2.5 py-1.5 text-[11px] font-bold text-zinc-600 transition hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800";
const BTN_PRIMARY = "rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-40";
const BTN_DANGER = "rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-[11px] font-bold text-rose-500 transition hover:bg-rose-500/10 disabled:opacity-40";

const stamp = (ts: number) => {
  if (!ts) return "—";
  try {
    return new Date(ts).toISOString().slice(0, 10);
  } catch {
    return "—";
  }
};

/**
 * The grant/revoke editor. Used both for a new person and for adjusting someone
 * who already has access, so the two paths cannot drift apart.
 */
function AccessEditor({
  catalog,
  target,
  initial,
  actorPermissions,
  actorIsOwner,
  onCancel,
  onSave,
  busy,
}: {
  catalog: Directory["catalog"];
  target: { user_id: string; username: string; display_name: string; is_suspended: boolean };
  initial: { preset: string; perms_add: string[]; perms_remove: string[]; note: string } | null;
  actorPermissions: string[];
  actorIsOwner: boolean;
  onCancel: () => void;
  onSave: (payload: { preset: string; perms_add: string[]; perms_remove: string[]; note: string }) => void;
  busy: boolean;
}) {
  const [preset, setPreset] = useState(initial?.preset || "moderator");
  const [add, setAdd] = useState<string[]>(initial?.perms_add || []);
  const [remove, setRemove] = useState<string[]>(initial?.perms_remove || []);
  const [note, setNote] = useState(initial?.note || "");

  const presetMeta = catalog.presets.find((p) => p.id === preset);
  const base = presetMeta?.permissions || [];
  const effective = useMemo(
    () => [...new Set([...base, ...add])].filter((p) => !remove.includes(p)),
    [base, add, remove]
  );

  // A non-owner cannot hand out a capability they do not hold. Disabled with the
  // reason visible, rather than refused after the fact.
  const beyondReach = (id: string) => !actorIsOwner && !actorPermissions.includes(id);
  const blocked = effective.filter((p) => beyondReach(p));

  const groups = useMemo(() => {
    const map = new Map<string, PermissionMeta[]>();
    for (const p of catalog.permissions) {
      const list = map.get(p.group) || [];
      list.push(p);
      map.set(p.group, list);
    }
    return [...map.entries()];
  }, [catalog.permissions]);

  const toggle = (id: string) => {
    const fromPreset = base.includes(id);
    if (fromPreset) {
      // Turning off something the preset includes is a removal; turning it back on
      // clears the removal rather than adding a redundant override.
      setRemove((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]));
      setAdd((a) => a.filter((x) => x !== id));
    } else {
      setAdd((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
      setRemove((r) => r.filter((x) => x !== id));
    }
  };

  return (
    <div className={`${CARD} p-3 space-y-3`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-black">
            {initial ? "Adjust access" : "Grant access"} · @{target.username}
          </div>
          <div className={`text-[10px] ${SUBTLE} truncate`}>{target.display_name}</div>
        </div>
        <button type="button" onClick={onCancel} className={BTN} disabled={busy}>
          Cancel
        </button>
      </div>

      {target.is_suspended && (
        <p className="rounded-lg bg-amber-500/10 px-2 py-1.5 text-[10px] font-bold text-amber-500">
          This account is suspended, so the access below resolves to nothing until it is reinstated.
        </p>
      )}

      {/* Preset */}
      <div className="space-y-1.5">
        <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Role preset</div>
        <div className="flex gap-1.5 flex-wrap">
          {catalog.presets
            .filter((p) => p.id !== "owner")
            .map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPreset(p.id);
                  setAdd([]);
                  setRemove([]);
                }}
                disabled={busy}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-40 ${
                  preset === p.id
                    ? "border-emerald-500 bg-emerald-500 text-zinc-950"
                    : "border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                {p.label}
              </button>
            ))}
        </div>
        {presetMeta && <p className={`text-[10px] ${SUBTLE}`}>{presetMeta.summary}</p>}
      </div>

      {/* Per-person overrides */}
      <div className="space-y-2">
        <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>
          Capabilities <span className="normal-case font-medium">— adjust for this person only</span>
        </div>
        {groups.map(([group, perms]) => (
          <div key={group} className="space-y-1">
            <div className="text-[10px] font-black text-emerald-500 dark:text-emerald-400">{group}</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
              {perms.map((p) => {
                const on = effective.includes(p.id);
                const fromPreset = base.includes(p.id);
                const unreachable = beyondReach(p.id);
                return (
                  <label
                    key={p.id}
                    title={unreachable ? "You cannot grant a capability you do not hold yourself" : p.hint}
                    className={`flex items-start gap-2 rounded-lg border px-2 py-1.5 text-[11px] transition ${
                      on ? "border-emerald-500/50 bg-emerald-500/5" : "border-zinc-200 dark:border-zinc-800"
                    } ${unreachable ? "opacity-45" : "cursor-pointer"}`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={busy || unreachable}
                      onChange={() => toggle(p.id)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-emerald-500"
                    />
                    <span className="min-w-0">
                      <span className="font-bold">{p.label}</span>
                      {fromPreset && <span className={`ml-1 text-[9px] ${SUBTLE}`}>preset</span>}
                      {on && !fromPreset && <span className="ml-1 text-[9px] font-bold text-emerald-500">added</span>}
                      {!on && fromPreset && <span className="ml-1 text-[9px] font-bold text-rose-500">removed</span>}
                      <span className={`block text-[9px] ${SUBTLE}`}>{p.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {blocked.length > 0 && (
        <p className="rounded-lg bg-rose-500/10 px-2 py-1.5 text-[10px] font-bold text-rose-500">
          You do not hold: {blocked.join(", ")} — remove them before saving, or ask an owner.
        </p>
      )}

      <div className="space-y-1">
        <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Note (visible to other owners)</div>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 200))}
          placeholder="e.g. Covers payouts while Ama is on leave"
          className={`${INPUT} w-full`}
          disabled={busy}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] ${SUBTLE}`}>{effective.length} of {catalog.permissions.length} capabilities</span>
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={busy || blocked.length > 0 || effective.length === 0}
          onClick={() => onSave({ preset, perms_add: add, perms_remove: remove, note })}
        >
          {busy ? "Saving…" : initial ? "Save changes" : "Grant access"}
        </button>
      </div>
    </div>
  );
}

export default function AdminStaff({ me, onChanged }: { me: StaffAccess | null; onChanged?: () => void }) {
  const [dir, setDir] = useState<Directory | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ target: { user_id: string; username: string; display_name: string; is_suspended: boolean }; initial: { preset: string; perms_add: string[]; perms_remove: string[]; note: string } | null } | null>(null);

  const actorIsOwner = Boolean(me?.is_owner);
  const actorPermissions = me?.permissions || [];

  const load = useCallback(async (q = "") => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/staff${q ? `?q=${encodeURIComponent(q)}` : ""}`, { cache: "no-store" });
      const json = (await res.json()) as { error?: string } & Partial<Directory>;
      if (!res.ok) {
        setError(String(json.error || `HTTP ${res.status}`));
        setDir(null);
      } else {
        setError("");
        setDir(json as Directory);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Candidate search is debounced: one request after the typing settles.
  useEffect(() => {
    const t = setTimeout(() => void load(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query, load]);

  const save = async (payload: { preset: string; perms_add: string[]; perms_remove: string[]; note: string }) => {
    if (!editing) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: editing.initial ? "update" : "grant", user_id: editing.target.user_id, ...payload }),
      });
      const json = (await res.json()) as { error?: string; ok?: boolean; suspended_no_access?: boolean };
      if (!res.ok) {
        setError(String(json.error || `HTTP ${res.status}`));
        return;
      }
      setNotice(
        json.suspended_no_access
          ? `Saved — but @${editing.target.username} is suspended, so this grants nothing until they are reinstated.`
          : `Saved. @${editing.target.username} was notified.`
      );
      setEditing(null);
      await load(query.trim());
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (entry: StaffEntry) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke", user_id: entry.user_id }),
      });
      const json = (await res.json()) as { error?: string; ok?: boolean };
      if (!res.ok) {
        setError(String(json.error || `HTTP ${res.status}`));
        return;
      }
      setNotice(`Access revoked for @${entry.username}.`);
      await load(query.trim());
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  };

  const permissionLabel = (id: string) => dir?.catalog.permissions.find((p) => p.id === id)?.label || id;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-bold">Staff access</h3>
          <p className={`text-[11px] ${SUBTLE}`}>
            {dir
              ? `${dir.staff.length} employee${dir.staff.length === 1 ? "" : "s"} with access · ${dir.owners.length} owner${dir.owners.length === 1 ? "" : "s"} · ${dir.managers} can manage staff`
              : "Grant a role, then adjust individual capabilities for that person."}
          </p>
        </div>
        <button type="button" className={BTN} onClick={() => void load(query.trim())} disabled={loading}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>

      {error && <p className="rounded-lg bg-rose-500/10 px-2.5 py-2 text-[11px] font-bold text-rose-500">{error}</p>}
      {notice && <p className="rounded-lg bg-emerald-500/10 px-2.5 py-2 text-[11px] font-bold text-emerald-500">{notice}</p>}

      {/* Owners: unconditional, and deliberately not editable here */}
      {dir && dir.owners.length > 0 && (
        <div className={`${CARD} p-3 space-y-1.5`}>
          <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Owners</div>
          {dir.owners.map((o) => (
            <div key={o.user_id} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-bold">
                @{o.username} <span className={`font-normal ${SUBTLE}`}>{o.display_name}</span>
              </span>
              <span className="shrink-0 text-[9px] font-bold uppercase rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-500">
                full access{o.is_suspended ? " · suspended" : ""}
              </span>
            </div>
          ))}
          <p className={`text-[10px] ${SUBTLE}`}>
            Owners hold every capability and cannot be reduced here — that is what keeps the console recoverable.
          </p>
        </div>
      )}

      {/* Current staff */}
      {dir && dir.staff.length > 0 && (
        <div className="space-y-2">
          {dir.staff.map((s) => (
            <div key={s.user_id} className={`${CARD} p-3 space-y-2`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold truncate">@{s.username}</span>
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-black uppercase text-emerald-500">
                      {s.preset_label}
                    </span>
                    {s.is_suspended && (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-black uppercase text-rose-500">
                        suspended · no access
                      </span>
                    )}
                    {s.perms_add.length > 0 && (
                      <span className={`rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-500`}>
                        +{s.perms_add.length} added
                      </span>
                    )}
                    {s.perms_remove.length > 0 && (
                      <span className={`rounded bg-zinc-500/15 px-1.5 py-0.5 text-[9px] font-bold ${SUBTLE}`}>
                        −{s.perms_remove.length} removed
                      </span>
                    )}
                  </div>
                  <div className={`text-[10px] ${SUBTLE}`}>
                    {s.display_name} · granted by @{s.granted_by || "unknown"} on {stamp(s.granted_at)}
                    {s.updated_at && s.updated_at !== s.granted_at ? ` · updated ${stamp(s.updated_at)}` : ""}
                  </div>
                  {s.note && <div className="text-[10px] italic text-zinc-500 dark:text-zinc-400">“{s.note}”</div>}
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    type="button"
                    className={BTN}
                    disabled={busy}
                    onClick={() =>
                      setEditing({
                        target: { user_id: s.user_id, username: s.username, display_name: s.display_name, is_suspended: s.is_suspended },
                        initial: { preset: s.preset, perms_add: s.perms_add, perms_remove: s.perms_remove, note: s.note },
                      })
                    }
                  >
                    Adjust
                  </button>
                  <button type="button" className={BTN_DANGER} disabled={busy} onClick={() => void revoke(s)}>
                    Revoke
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {s.effective.length === 0 ? (
                  <span className={`text-[10px] ${SUBTLE}`}>No effective capabilities.</span>
                ) : (
                  s.effective.map((p) => (
                    <span key={p} className="rounded bg-zinc-500/10 px-1.5 py-0.5 text-[9px] font-bold text-zinc-600 dark:text-zinc-300">
                      {permissionLabel(p)}
                    </span>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Editor (new grant or adjustment) */}
      {editing && dir && (
        <AccessEditor
          catalog={dir.catalog}
          target={editing.target}
          initial={editing.initial}
          actorPermissions={actorPermissions}
          actorIsOwner={actorIsOwner}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={(payload) => void save(payload)}
        />
      )}

      {/* Grant to somebody new */}
      {!editing && dir && (
        <div className={`${CARD} p-3 space-y-2`}>
          <div className={`text-[10px] font-bold uppercase ${SUBTLE}`}>Grant access to an employee</div>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value.slice(0, 80))}
            placeholder="Search by username, name or email…"
            className={`${INPUT} w-full`}
          />
          {dir.candidates.length === 0 ? (
            <p className={`text-[11px] ${SUBTLE}`}>
              {query ? `Nobody matches “${query}”.` : "Everybody with an account already has access, or there are no other accounts yet."}
            </p>
          ) : (
            <div className="space-y-1">
              {dir.candidates.map((c) => (
                <div key={c.user_id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="min-w-0 truncate">
                    <span className="font-bold">@{c.username}</span>
                    <span className={` ${SUBTLE}`}> · {c.display_name} · {c.email}</span>
                    {c.is_suspended && <span className="ml-1 text-[9px] font-bold uppercase text-rose-500">suspended</span>}
                  </span>
                  <button
                    type="button"
                    className={BTN_PRIMARY}
                    disabled={busy}
                    onClick={() =>
                      setEditing({
                        target: { user_id: c.user_id, username: c.username, display_name: c.display_name, is_suspended: c.is_suspended },
                        initial: null,
                      })
                    }
                  >
                    Grant
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className={`text-[10px] ${SUBTLE}`}>
            Employees need a Elsku account first — sign them up, then grant access here. Revoking deletes the grant outright.
          </p>
        </div>
      )}

      {/* The capability catalog, so a new owner can read what each one means */}
      {dir && (
        <details className={`${CARD} p-3`}>
          <summary className="cursor-pointer text-[11px] font-bold">What each capability does</summary>
          <div className="mt-2 space-y-2">
            {[...new Map(dir.catalog.permissions.map((p) => [p.group, p.group])).values()].map((group) => (
              <div key={group}>
                <div className="text-[10px] font-black text-emerald-500 dark:text-emerald-400">{group}</div>
                {dir.catalog.permissions
                  .filter((p) => p.group === group)
                  .map((p) => (
                    <div key={p.id} className="text-[10px]">
                      <span className="font-bold">{p.label}</span> <span className={SUBTLE}>— {p.hint}</span>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
