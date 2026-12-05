"use client";

import { useCallback, useEffect, useState } from "react";
import { postJson } from "@/components/useAppState";

type Source = "upload" | "odoo" | "tally" | "sap";
type SapAuth = "oauth" | "user" | "apikey";
const ERP_NAME: Record<Source, string> = { upload: "file upload", odoo: "Odoo", tally: "Tally", sap: "SAP" };
interface Connection {
  source: Source;
  connectedAt: string | null;
  lastSyncMonth: string | null;
  lastSyncAt: string | null;
  odoo: { url: string; database: string; keyHint: string } | null;
  tally: { url: string; company: string; items: string } | null;
  sap: { url: string; plant: string; items: string; authType: SapAuth; user: string; secretHint: string } | null;
  exampleTallyItems: string;
  exampleSapItems: string;
  sync: SyncState | null;
}
type RunStatus = "waiting_files" | "no_data" | "unreachable" | "auth_failed" | "error";
interface SyncState {
  autoSync: boolean; syncDay: number; needsReconnect: boolean; lastError: string | null;
  lastMonth: string; lastMonthImported: boolean; nextRun: string | null;
  runs: { month: string; status: RunStatus; detail: string; attempts: number; checked_at: string; late: boolean }[];
}
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

const OPTIONS: { id: Source; title: string; text: string; disabled?: boolean }[] = [
  { id: "upload", title: "Upload files", text: "Export the five month-end files yourself (CSV, Excel or PDF certificates)." },
  { id: "odoo", title: "Odoo", text: "Connect your Odoo (19 or later) with an API key you create in Odoo." },
  { id: "tally", title: "Tally", text: "Read from TallyPrime on your network (HTTP server, port 9000)." },
  { id: "sap", title: "SAP S/4HANA", text: "Sign in with SAP and approve read access, or use a communication user (Cloud or on-premise)." },
];

const CODE_OPTIONS = ["COKCOAL", "PCICOAL", "COKEPUR", "LIMEST", "DOLO", "SCRAP", "IRONORE", "NATGAS", "HOTMETAL", "CRUDE", "HRC", "TAR"];
interface Suggestion {
  key: string; label: string; units: string[]; seenIn: string[]; lines: number;
  code: string | null; confidence: "high" | "medium" | "low"; reason: string; warning: string;
}
const CONF_STYLE: Record<Suggestion["confidence"], [string, string]> = {
  high: ["var(--ok-bg)", "var(--ok)"], medium: ["var(--warn-bg)", "var(--warn)"], low: ["var(--bad-bg)", "var(--bad)"],
};

/** AI-suggested item -> material code mapping. The mill reviews each line; only then is the text mapping filled in. */
function ItemSuggestions({ erp, body, onUse }: { erp: string; body: () => object; onUse: (text: string) => void }) {
  const [rows, setRows] = useState<Suggestion[] | null>(null);
  const [meta, setMeta] = useState<{ from: string; to: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function suggest() {
    setBusy(true); setErr(null);
    try {
      const res = await postJson("/api/connection/suggest-items", body());
      setRows(res.suggestions);
      setMeta({ from: res.from, to: res.to });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const setCode = (key: string, code: string) => setRows((rs) => rs?.map((r) => (r.key === key ? { ...r, code: code || null } : r)) ?? null);
  const mapped = rows?.filter((r) => r.code) ?? [];

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-chip/50 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={suggest}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M8 1.5 9.3 5.7 13.5 7 9.3 8.3 8 12.5 6.7 8.3 2.5 7l4.2-1.3L8 1.5ZM13 11.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5.5-1.5Z" />
          </svg>
          {busy ? `Reading ${erp} items…` : rows ? "Suggest again" : `Suggest the mapping with AI`}
        </button>
        <span className="text-xs text-muted">Reads the items {erp} actually used in the last six closed months and suggests a code for each. You check every line.</span>
      </div>
      {err ? <p className="text-sm text-bad">{err}</p> : null}
      {rows ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left">
                <tr><th className="py-2">{erp} item</th><th>How it moved</th><th>Unit</th><th>Material code</th><th>Confidence</th><th>Why</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-line align-top">
                    <td className="py-2"><div className="font-medium">{r.label}</div>{r.label !== r.key ? <div className="font-mono text-xs text-muted">{r.key}</div> : null}</td>
                    <td className="py-2 text-xs text-ink-2">{r.seenIn.join(", ")} · {r.lines} line{r.lines === 1 ? "" : "s"}</td>
                    <td className="py-2 font-mono text-xs">{r.units.join(", ") || "—"}</td>
                    <td className="py-2">
                      <select aria-label={`Material code for ${r.label}`} className="input !w-auto !py-1 font-mono text-xs" value={r.code ?? ""} onChange={(e) => setCode(r.key, e.target.value)}>
                        <option value="">Not a production material</option>
                        {CODE_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td className="py-2"><span className="badge" style={{ background: CONF_STYLE[r.confidence][0], color: CONF_STYLE[r.confidence][1] }}>{r.confidence}</span></td>
                    <td className="py-2 text-xs text-ink-2">
                      {r.reason}
                      {r.warning ? <div className="mt-0.5 font-medium text-bad">Check: {r.warning}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn" disabled={!mapped.length} onClick={() => onUse(mapped.map((r) => `${r.key} = ${r.code}`).join("\n"))}>
              Use these {mapped.length} mappings
            </button>
            <span className="text-xs text-muted">
              Items from {meta?.from} to {meta?.to}. AI suggestions, checked by code for unit and movement; you decide. Nothing is saved until you connect.
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}

function previousMonth() {
  const d = new Date();
  d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Mill chooses where month-end data comes from, connects an ERP, and syncs a month. */
export default function DataSource({ onSource, onImported, onUploadInstead }: {
  onSource: (s: Source) => void; onImported: (month: string) => void; onUploadInstead: () => void;
}) {
  const [conn, setConn] = useState<Connection | null>(null);
  const [choice, setChoice] = useState<Source>("upload");
  const [form, setForm] = useState({ url: "", database: "", apiKey: "", company: "", items: "", plant: "", authType: "oauth" as SapAuth, user: "", secret: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState(previousMonth());
  const [plant, setPlant] = useState<File[]>([]);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = useCallback((c: Connection) => {
    setConn(c);
    setChoice(c.source);
    onSource(c.source);
    setForm({
      url: c.odoo?.url ?? c.tally?.url ?? c.sap?.url ?? "",
      database: c.odoo?.database ?? "",
      apiKey: "",
      company: c.tally?.company ?? "",
      items: c.tally?.items ?? c.sap?.items ?? (c.source === "sap" ? c.exampleSapItems : c.exampleTallyItems),
      plant: c.sap?.plant ?? "",
      authType: c.sap?.authType ?? "oauth",
      user: c.sap?.user ?? "",
      secret: "",
    });
  }, [onSource]);

  useEffect(() => {
    fetch("/api/connection", { cache: "no-store" }).then((r) => r.json()).then((c) => { if (!c.error) apply(c); });
    // Back from "Sign in with SAP": show the result once, then drop it from the address bar.
    const q = new URLSearchParams(window.location.search);
    if (q.get("sapSignIn")) {
      setMsg({ ok: q.get("sapSignIn") === "ok", text: q.get("msg") ?? "" });
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [apply]);

  function choose(s: Source) {
    setChoice(s);
    setMsg(null);
    // Each ERP has its own address and item list: start from the saved one or the example.
    setForm((f) => ({
      ...f,
      url: s === conn?.source ? (conn.odoo?.url ?? conn.tally?.url ?? conn.sap?.url ?? "") : s === "tally" ? "http://localhost:9000" : "",
      items: s === "sap" ? (conn?.sap?.items ?? conn?.exampleSapItems ?? "") : (conn?.tally?.items ?? conn?.exampleTallyItems ?? ""),
    }));
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      if (choice === "sap" && form.authType === "oauth") {
        const res = await postJson("/api/connection/sap/start", { url: form.url, plant: form.plant, items: form.items, clientId: form.user, clientSecret: form.secret });
        window.location.href = res.redirect; // the mill logs in on its own SAP page and approves
        return;
      }
      const body = choice === "upload" ? { source: choice }
        : choice === "odoo" ? { source: choice, url: form.url, database: form.database, apiKey: form.apiKey }
        : choice === "sap" ? { source: choice, url: form.url, plant: form.plant, items: form.items, authType: form.authType, user: form.user, secret: form.secret }
        : { source: choice, url: form.url, company: form.company, items: form.items };
      const res = await postJson("/api/connection", body);
      apply(res.connection);
      setMsg({ ok: true, text: res.message });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function sync(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setSyncMsg(null);
    try {
      const fd = new FormData();
      fd.append("month", month);
      plant.forEach((f) => fd.append("files", f));
      const res = await fetch("/api/connection/sync", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setSyncMsg({ ok: true, text: `${data.month} synced: ${data.pulled.receipts} receipt lines, ${data.pulled.stocks} stock counts, ${data.pulled.days} production days from ${erpName}; ${data.pulled.skipped} non-production line(s) left out. ${data.openIssues} issue(s) to resolve below.` });
      const c = await (await fetch("/api/connection", { cache: "no-store" })).json();
      setConn(c);
      onImported(data.month);
    } catch (err) {
      setSyncMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function saveAuto(autoSync: boolean, syncDay: number) {
    try {
      const res = await postJson("/api/connection/auto", { autoSync, syncDay });
      setConn(res.connection);
    } catch (err) {
      setSyncMsg({ ok: false, text: (err as Error).message });
    }
  }

  async function checkNow(m: string) {
    setBusy(true); setSyncMsg(null);
    try {
      const res = await postJson("/api/connection/pull", { month: m });
      setConn(res.connection);
    } catch (err) {
      setSyncMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  /** Open this ERP's connect form, filled in, with the field to re-enter focused. */
  function reconnect() {
    if (!conn) return;
    choose(conn.source);
    const oauth = conn.source === "sap" && conn.sap?.authType === "oauth";
    setMsg({ ok: false, text: conn.source === "tally" ? "Check the Tally address and company, then click Test and save again."
      : oauth ? "Click Sign in with SAP and approve read access again."
      : `Enter a new ${conn.source === "odoo" ? "API key" : "password or API key"}, then click Test and save again.` });
    const field = conn.source === "odoo" ? "odoo-key" : oauth ? "sap-signin" : conn.source === "sap" ? "sap-secret" : "tally-url";
    setTimeout(() => { const el = document.getElementById(field); el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus(); }, 50);
  }

  function addFilesFor(m: string) {
    setMonth(m);
    setTimeout(() => { const el = document.getElementById("sync-files"); el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus(); }, 50);
  }

  const erpName = ERP_NAME[conn?.source ?? "upload"];
  const auto = conn?.sync ?? null;
  const connected = conn && conn.source !== "upload" && conn.source === choice;
  const keyPage = /^https?:\/\/\S+/.test(form.url) ? `${form.url.replace(/\/+$/, "")}/odoo/action-base.action_res_users_my?debug=1` : null;

  return (
    <section className="card p-5">
      <h2 className="font-display text-lg font-semibold">Where does your month-end data come from?</h2>
      {auto?.needsReconnect ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm" style={{ borderColor: "var(--bad)", background: "var(--bad-bg)" }}>
          <span><b>Reconnect {erpName}.</b> {auto.lastError?.replace(/[.s]*$/, ".")} Automatic sync is paused until you reconnect.</span>
          <span className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={reconnect}>Reconnect {erpName}</button>
            <button type="button" className="btn btn-ghost" onClick={onUploadInstead}>Upload files instead</button>
          </span>
        </div>
      ) : null}
      <fieldset className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <legend className="sr-only">Data source</legend>
        {OPTIONS.map((o) => {
          const active = choice === o.id;
          return (
            <label
              key={o.id}
              className={`card flex cursor-pointer flex-col gap-1 p-4 text-sm ${o.disabled ? "cursor-not-allowed opacity-60" : ""}`}
              style={active ? { borderColor: "var(--accent)", boxShadow: "0 0 0 1px var(--accent)" } : undefined}
            >
              <span className="flex flex-wrap items-center gap-x-2 font-bold">
                <input type="radio" name="data-source" value={o.id} checked={active} disabled={o.disabled} onChange={() => choose(o.id as Source)} />
                {o.title}
                {conn?.source === o.id && o.id !== "upload" ? <span className="text-xs font-normal text-ok">Connected</span> : null}
              </span>
              <span className="text-ink-2">{o.text}</span>
            </label>
          );
        })}
      </fieldset>

      <form onSubmit={connect} className="mt-4 flex flex-col gap-3">
        {choice === "odoo" ? (
          <>
            <ol className="list-decimal pl-5 text-sm text-ink-2">
              <li>Enter your Odoo address and database name.</li>
              <li>Open Odoo, log in, and under <b>Account Security → API Keys</b> click <b>New API Key</b>. Use a user that can read Inventory and Manufacturing.</li>
              <li>Paste the key here and connect. We test it before saving; the key never leaves our server.</li>
            </ol>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1"><span className="label">Odoo address</span>
                <input id="odoo-url" className="input" placeholder="https://yourcompany.odoo.com" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Database</span>
                <input id="odoo-db" className="input" placeholder="yourcompany" value={form.database} onChange={(e) => setForm({ ...form, database: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">API key</span>
                <input id="odoo-key" type="password" autoComplete="off" className="input"
                  placeholder={conn?.odoo ? `Saved (${conn.odoo.keyHint}); leave empty to keep` : "Paste the key from Odoo"}
                  value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {keyPage
                ? <a className="btn btn-ghost" href={keyPage} target="_blank" rel="noopener noreferrer">Open Odoo to create an API key ↗</a>
                : <span className="text-sm text-muted">Enter the Odoo address to open it.</span>}
              <button className="btn" disabled={busy}>{busy ? "Testing…" : connected ? "Test and save again" : "Connect Odoo"}</button>
            </div>
          </>
        ) : choice === "sap" ? (
          <>
            {form.authType === "oauth" ? (
              <ol className="list-decimal pl-5 text-sm text-ink-2">
                <li>Once: your SAP admin registers CarbonLedger as an <b>OAuth 2.0 client</b> for the standard APIs
                  <code> API_MATERIAL_DOCUMENT_SRV</code>, <code>API_PHYSICAL_INVENTORY_DOC_SRV</code> and <code>API_BUSINESS_PARTNER</code> (read only), plus optionally <code>API_PRODUCT_SRV</code> (material descriptions, for the AI mapping suggestion),
                  with this redirect address: <code>{typeof window === "undefined" ? "" : `${window.location.origin}/api/connection/sap/callback`}</code>. They give you a client ID and secret.</li>
                <li>Enter the API address, plant and client, then click <b>Sign in with SAP</b>: you log in on your own SAP page and approve read access.
                  We never see your SAP password; we keep a renewable token, encrypted.</li>
                <li>Tell us which SAP material number is which material (one per line: <code>material number = CODE</code>).</li>
              </ol>
            ) : (
              <ol className="list-decimal pl-5 text-sm text-ink-2">
                <li>Your SAP team creates a <b>communication user</b> and a <b>communication arrangement</b> that exposes the standard APIs
                  <code> API_MATERIAL_DOCUMENT_SRV</code>, <code>API_PHYSICAL_INVENTORY_DOC_SRV</code>, and optionally <code>API_BUSINESS_PARTNER</code> (supplier names) and <code>API_PRODUCT_SRV</code> (material descriptions, for the AI mapping suggestion). Read access is enough.</li>
                <li>Enter the API address, your plant, and the user. We test it before saving; the password never leaves our server.</li>
                <li>Tell us which SAP material number is which material (one per line: <code>material number = CODE</code>).</li>
              </ol>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 sm:col-span-2"><span className="label">SAP API address</span>
                <input id="sap-url" className="input" placeholder="https://my000000-api.s4hana.cloud.sap/sap/opu/odata/sap" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Plant</span>
                <input id="sap-plant" className="input" placeholder="1710" value={form.plant} onChange={(e) => setForm({ ...form, plant: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Sign-in</span>
                <select id="sap-auth" className="input" value={form.authType} onChange={(e) => setForm({ ...form, authType: e.target.value as SapAuth, secret: "" })}>
                  <option value="oauth">Sign in with SAP (OAuth)</option>
                  <option value="user">Communication user</option>
                  <option value="apikey">API key (SAP API sandbox)</option>
                </select>
              </label>
              {form.authType !== "apikey" ? (
                <label className="flex flex-col gap-1"><span className="label">{form.authType === "oauth" ? "OAuth client ID" : "User"}</span>
                  <input id="sap-user" className="input" autoComplete="off" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
                </label>
              ) : null}
              <label className="flex flex-col gap-1"><span className="label">{form.authType === "oauth" ? "OAuth client secret" : form.authType === "user" ? "Password" : "API key"}</span>
                <input id="sap-secret" type="password" autoComplete="off" className="input"
                  placeholder={conn?.sap && conn.sap.authType === form.authType ? `Saved (${conn.sap.secretHint}); leave empty to keep` : ""}
                  value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
              </label>
            </div>
            <ItemSuggestions erp="SAP" onUse={(items) => setForm((f) => ({ ...f, items }))}
              body={() => ({ source: "sap", url: form.url, plant: form.plant, items: form.items, authType: form.authType, user: form.user, secret: form.secret })} />
            <label className="flex flex-col gap-1"><span className="label">SAP material numbers → material codes</span>
              <textarea id="sap-items" className="input min-h-40 font-mono text-xs" value={form.items} onChange={(e) => setForm({ ...form, items: e.target.value })} />
            </label>
            <div><button id="sap-signin" className="btn" disabled={busy}>{form.authType === "oauth" ? (busy ? "Opening SAP…" : "Sign in with SAP") : busy ? "Testing…" : connected ? "Test and save again" : "Connect SAP"}</button></div>
          </>
        ) : choice === "tally" ? (
          <>
            <p className="text-sm text-ink-2">
              In TallyPrime: <b>F1 Help → Settings → Advanced Configuration</b>, enable the HTTP server (port 9000) and keep the company open.
              Tally names items freely, so tell us which stock item is which material (one per line: <code>Tally item name = CODE</code>).
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1"><span className="label">Tally address</span>
                <input id="tally-url" className="input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Company (exactly as in Tally)</span>
                <input id="tally-company" className="input" placeholder="Kaveri Steel Ltd" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              </label>
            </div>
            <ItemSuggestions erp="Tally" onUse={(items) => setForm((f) => ({ ...f, items }))}
              body={() => ({ source: "tally", url: form.url, company: form.company, items: form.items })} />
            <label className="flex flex-col gap-1"><span className="label">Stock items → material codes</span>
              <textarea id="tally-items" className="input min-h-40 font-mono text-xs" value={form.items} onChange={(e) => setForm({ ...form, items: e.target.value })} />
            </label>
            <div><button className="btn" disabled={busy}>{busy ? "Testing…" : connected ? "Test and save again" : "Connect Tally"}</button></div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-ink-2">You upload the exports below each month.</span>
            {conn && conn.source !== "upload" ? <button className="btn btn-ghost" disabled={busy}>Switch to file upload</button> : null}
          </div>
        )}
        {msg ? <p role="status" className={`text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p> : null}
      </form>

      {connected && auto ? (
        <div className="mt-5 flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="font-bold">Automatic monthly sync</h3>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input id="auto-sync" type="checkbox" checked={auto.autoSync} onChange={(e) => saveAuto(e.target.checked, auto.syncDay)} />
              Pull last month from {erpName} automatically on day
            </label>
            <select id="sync-day" aria-label="Day of the month" className="input" style={{ width: "4.5rem" }} value={auto.syncDay} disabled={!auto.autoSync} onChange={(e) => saveAuto(true, Number(e.target.value))}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <span>of each month.</span>
          </div>
          <p className="text-sm text-ink-2">
            {auto.lastMonthImported ? `${auto.lastMonth} is imported.`
              : !auto.autoSync ? `Automatic sync is off. Use Sync now below, or upload the files.`
              : auto.nextRun ? `${auto.lastMonth}: automatic pull from ${erpName} on ${day(auto.nextRun)}.` : null}
          </p>
          {auto.runs.length ? (
            <ul className="flex flex-col gap-2">
              {auto.runs.map((r) => (
                <li key={r.month} className="rounded-lg border border-line p-3 text-sm" style={{ borderLeft: `3px solid var(--${r.status === "waiting_files" ? "ok" : r.status === "no_data" ? "warn" : "bad"})` }}>
                  <p>
                    <b>{r.month}:</b>{" "}
                    {r.status === "waiting_files" ? `pulled from ${erpName} on ${day(r.checked_at)}: ${r.detail}. Add lab certificates and gas-meter readings to finish.`
                      : r.status === "no_data" ? `no production in ${erpName} yet (checked ${day(r.checked_at)}). We'll check again tomorrow.`
                      : r.status === "unreachable" ? `${r.detail} (checked ${day(r.checked_at)}). We'll try again tomorrow.`
                      : r.status === "auth_failed" ? `${r.detail} (${day(r.checked_at)}). Reconnect to resume.`
                      : `${r.detail} (checked ${day(r.checked_at)}).`}
                  </p>
                  {r.late ? <p className="mt-1 text-bad">Automatic sync hasn&apos;t worked for {r.month}. Use Sync now, or upload the files instead.</p> : null}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {r.status === "waiting_files" ? <button type="button" className="btn" onClick={() => addFilesFor(r.month)}>Add files for {r.month}</button> : null}
                    {r.status === "auth_failed" ? <button type="button" className="btn" onClick={reconnect}>Reconnect {erpName}</button> : null}
                    {r.status !== "waiting_files" && r.status !== "auth_failed" ? <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => checkNow(r.month)}>{busy ? "Checking…" : `Check ${erpName} now`}</button> : null}
                    {r.status !== "waiting_files" ? <button type="button" className="btn btn-ghost" onClick={onUploadInstead}>Upload files instead</button> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {connected ? (
        <form onSubmit={sync} className="mt-5 flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="font-bold">Sync now from {erpName}</h3>
          <p className="text-sm text-ink-2">
            Pull a month right away and import it: goods receipts, stockyard counts and production come from {erpName}.
            Add the two files {erpName} doesn&apos;t hold: lab certificates and gas-meter daily totals (CSV or Excel).
            {conn.lastSyncMonth ? ` Last synced: ${conn.lastSyncMonth}.` : ""}{" "}
            <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={onUploadInstead}>Upload all five files instead</button>
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1"><span className="label">Month</span>
              <input id="sync-month" type="month" className="input" max={previousMonth()} value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1"><span className="label">Lab certificates + gas meter</span>
              <input id="sync-files" type="file" multiple accept=".csv,text/csv,.xlsx,.xls" className="text-sm" onChange={(e) => setPlant(Array.from(e.target.files ?? []))} />
            </label>
            <button className="btn" disabled={busy || !month || plant.length !== 2}>{busy ? `Syncing from ${erpName}…` : `Sync ${month} from ${erpName}`}</button>
          </div>
          {syncMsg ? <p role="status" className={`text-sm ${syncMsg.ok ? "text-ok" : "text-bad"}`}>{syncMsg.text}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
