"use client";

import { useCallback, useEffect, useState } from "react";
import { postJson } from "@/components/useAppState";

type Source = "upload" | "odoo" | "tally" | "sap";
const ERP_NAME: Record<Source, string> = { upload: "file upload", odoo: "Odoo", tally: "Tally", sap: "SAP" };
interface Connection {
  source: Source;
  connectedAt: string | null;
  lastSyncMonth: string | null;
  lastSyncAt: string | null;
  odoo: { url: string; database: string; keyHint: string } | null;
  tally: { url: string; company: string; items: string } | null;
  sap: { url: string; plant: string; items: string; authType: "user" | "apikey"; user: string; secretHint: string } | null;
  exampleTallyItems: string;
  exampleSapItems: string;
}

const OPTIONS: { id: Source; title: string; text: string; disabled?: boolean }[] = [
  { id: "upload", title: "Upload files", text: "Export the five month-end files yourself (CSV, Excel or PDF certificates)." },
  { id: "odoo", title: "Odoo", text: "Connect your Odoo (19 or later) with an API key you create in Odoo." },
  { id: "tally", title: "Tally", text: "Read from TallyPrime on your network (HTTP server, port 9000)." },
  { id: "sap", title: "SAP S/4HANA", text: "Read through SAP's standard APIs with a communication user (Cloud or on-premise)." },
];

function previousMonth() {
  const d = new Date();
  d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Mill chooses where month-end data comes from, connects an ERP, and syncs a month. */
export default function DataSource({ onSource, onImported }: { onSource: (s: Source) => void; onImported: (month: string) => void }) {
  const [conn, setConn] = useState<Connection | null>(null);
  const [choice, setChoice] = useState<Source>("upload");
  const [form, setForm] = useState({ url: "", database: "", apiKey: "", company: "", items: "", plant: "", authType: "user" as "user" | "apikey", user: "", secret: "" });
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
      authType: c.sap?.authType ?? "user",
      user: c.sap?.user ?? "",
      secret: "",
    });
  }, [onSource]);

  useEffect(() => {
    fetch("/api/connection", { cache: "no-store" }).then((r) => r.json()).then((c) => { if (!c.error) apply(c); });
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

  const erpName = ERP_NAME[conn?.source ?? "upload"];
  const connected = conn && conn.source !== "upload" && conn.source === choice;
  const keyPage = /^https?:\/\/\S+/.test(form.url) ? `${form.url.replace(/\/+$/, "")}/odoo/action-base.action_res_users_my?debug=1` : null;

  return (
    <section className="card p-5">
      <h2 className="font-display text-lg font-semibold">Where does your month-end data come from?</h2>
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
              <span className="flex items-center gap-2 font-bold">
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
            <ol className="list-decimal pl-5 text-sm text-ink-2">
              <li>Your SAP team creates a <b>communication user</b> and a <b>communication arrangement</b> that exposes the standard APIs
                <code> API_MATERIAL_DOCUMENT_SRV</code>, <code>API_PHYSICAL_INVENTORY_DOC_SRV</code> and (for supplier names) <code>API_BUSINESS_PARTNER</code>. Read access is enough.</li>
              <li>Enter the API address, your plant, and the user. We test it before saving; the password never leaves our server.</li>
              <li>Tell us which SAP material number is which material (one per line: <code>material number = CODE</code>).</li>
            </ol>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 sm:col-span-2"><span className="label">SAP API address</span>
                <input id="sap-url" className="input" placeholder="https://my000000-api.s4hana.cloud.sap/sap/opu/odata/sap" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Plant</span>
                <input id="sap-plant" className="input" placeholder="1710" value={form.plant} onChange={(e) => setForm({ ...form, plant: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Sign-in</span>
                <select id="sap-auth" className="input" value={form.authType} onChange={(e) => setForm({ ...form, authType: e.target.value as "user" | "apikey", secret: "" })}>
                  <option value="user">Communication user</option>
                  <option value="apikey">API key (SAP API sandbox)</option>
                </select>
              </label>
              {form.authType === "user" ? (
                <label className="flex flex-col gap-1"><span className="label">User</span>
                  <input id="sap-user" className="input" autoComplete="off" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
                </label>
              ) : null}
              <label className="flex flex-col gap-1"><span className="label">{form.authType === "user" ? "Password" : "API key"}</span>
                <input id="sap-secret" type="password" autoComplete="off" className="input"
                  placeholder={conn?.sap && conn.sap.authType === form.authType ? `Saved (${conn.sap.secretHint}); leave empty to keep` : ""}
                  value={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.value })} />
              </label>
            </div>
            <label className="flex flex-col gap-1"><span className="label">SAP material numbers → material codes</span>
              <textarea id="sap-items" className="input min-h-40 font-mono text-xs" value={form.items} onChange={(e) => setForm({ ...form, items: e.target.value })} />
            </label>
            <div><button className="btn" disabled={busy}>{busy ? "Testing…" : connected ? "Test and save again" : "Connect SAP"}</button></div>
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

      {connected ? (
        <form onSubmit={sync} className="mt-5 flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="font-bold">Monthly sync from {erpName}</h3>
          <p className="text-sm text-ink-2">
            After each month closes, sync it: goods receipts, stockyard counts and production come from {erpName}.
            Add the two files {erpName} doesn&apos;t hold: lab certificates and gas-meter daily totals (CSV or Excel).
            {conn.lastSyncMonth ? ` Last synced: ${conn.lastSyncMonth}.` : ""}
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
