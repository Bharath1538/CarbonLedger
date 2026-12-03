"use client";

import { useState } from "react";
import { useAppState, postJson } from "@/components/useAppState";
import { PageHead, StatusPill, SetupNeeded, t } from "@/components/ui";
import { SOURCE_STREAMS, seePerTonne } from "@/lib/cbam";

const DOCS = [
  ["coal_invoice", "Coking coal invoice"],
  ["gas_invoice", "Natural gas invoice"],
  ["limestone_invoice", "Limestone invoice"],
  ["production_log", "Production log"],
] as const;

export default function MillPage() {
  const { state, refresh } = useAppState();
  const [form, setForm] = useState({ month: "2026-12", coking_coal: "6400", natural_gas: "490", limestone: "1800", production_t: "10200" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ship, setShip] = useState({ code: "KS-2203", activity_id: "", tonnes: "800" });
  const [shipMsg, setShipMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (state && !state.ready) return <SetupNeeded />;
  const preview = seePerTonne({
    coking_coal: +form.coking_coal || 0, natural_gas: +form.natural_gas || 0, limestone: +form.limestone || 0, production_t: +form.production_t || 0,
  });

  async function submitMonth(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/activity", { method: "POST", body: new FormData(formEl) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMsg({ ok: true, text: `${form.month} saved.` });
      formEl.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach((i) => (i.value = ""));
      refresh();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function submitShipment(e: React.FormEvent) {
    e.preventDefault();
    setShipMsg(null);
    try {
      await postJson("/api/shipments", { code: ship.code, activity_id: Number(ship.activity_id), tonnes: Number(ship.tonnes) });
      setShipMsg({ ok: true, text: `${ship.code} sent to the verifier.` });
      refresh();
    } catch (err) {
      setShipMsg({ ok: false, text: (err as Error).message });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="Mill · Kaveri Steel Ltd · Jamshedpur, India · CN 7208, BF/BOF" title="Monthly emissions data">
        Record what the plant burned and produced, and attach the document behind each number. Steel counts direct emissions only, so bought electricity isn&apos;t needed.
      </PageHead>

      <section className="card min-w-0 p-5">
        <h2 className="font-display text-lg font-bold">Recorded months</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm num">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-2">Month</th><th>Produced</th><th>Coal</th><th>Gas</th><th>Limestone</th><th>Emissions</th><th>t CO₂e / t</th><th>Documents</th></tr>
            </thead>
            <tbody>
              {state?.activity.map((a) => (
                <tr key={a.id} className="border-t border-line">
                  <td className="py-2 font-mono">{a.month}</td>
                  <td>{t(a.production_t)} t</td>
                  <td>{t(a.coking_coal)} t</td>
                  <td>{t(a.natural_gas)} t</td>
                  <td>{t(a.limestone)} t</td>
                  <td>{t(a.emissions_t)} t</td>
                  <td className="font-semibold">{t(a.see, 2)}</td>
                  <td>
                    {a.missing.length === 0 ? (
                      <span className="text-ok">All {a.evidence.length} attached</span>
                    ) : (
                      <span className="text-bad">Missing: {a.missing.map((m) => m.label).join(", ")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <form onSubmit={submitMonth} className="card flex min-w-0 flex-col gap-3 p-5">
          <h2 className="font-display text-lg font-bold">Add a month</h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1"><span className="label">Month</span>
              <input id="month" name="month" className="input" value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} placeholder="2026-12" />
            </label>
            <label className="flex flex-col gap-1"><span className="label">Produced (t)</span>
              <input id="production_t" name="production_t" type="number" min="0" className="input" value={form.production_t} onChange={(e) => setForm({ ...form, production_t: e.target.value })} />
            </label>
            {(Object.keys(SOURCE_STREAMS) as (keyof typeof SOURCE_STREAMS)[]).map((k) => (
              <label key={k} className="flex flex-col gap-1" title={SOURCE_STREAMS[k].note}><span className="label">{SOURCE_STREAMS[k].label} (t)</span>
                <input id={k} name={k} type="number" min="0" className="input" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className="grid gap-2">
            <span className="label">Source documents</span>
            {DOCS.map(([key, label]) => (
              <label key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-chip px-3 py-2 text-sm">
                <span>{label}</span>
                <input id={key} name={key} type="file" className="max-w-[220px] text-xs" />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
            <span className="text-sm text-ink-2">Calculated intensity</span>
            <span className="font-display text-xl font-bold num">{t(preview, 2)} t CO₂e/t</span>
          </div>
          <div className="flex items-center gap-3">
            <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save month"}</button>
            {msg ? <span className={`text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</span> : null}
          </div>
        </form>

        <div className="flex min-w-0 flex-col gap-5">
          <form onSubmit={submitShipment} className="card flex flex-col gap-3 p-5">
            <h2 className="font-display text-lg font-bold">Submit a shipment for verification</h2>
            <div className="grid grid-cols-3 gap-3">
              <label className="flex flex-col gap-1"><span className="label">Code</span>
                <input id="ship-code" className="input" value={ship.code} onChange={(e) => setShip({ ...ship, code: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1"><span className="label">Month</span>
                <select id="ship-month" className="input" value={ship.activity_id} onChange={(e) => setShip({ ...ship, activity_id: e.target.value })}>
                  <option value="">Choose…</option>
                  {state?.activity.map((a) => <option key={a.id} value={a.id}>{a.month}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1"><span className="label">Tonnes</span>
                <input id="ship-tonnes" type="number" min="1" className="input" value={ship.tonnes} onChange={(e) => setShip({ ...ship, tonnes: e.target.value })} />
              </label>
            </div>
            <div className="flex items-center gap-3">
              <button className="btn" disabled={!ship.activity_id}>Submit</button>
              {shipMsg ? <span className={`text-sm ${shipMsg.ok ? "text-ok" : "text-bad"}`}>{shipMsg.text}</span> : null}
            </div>
          </form>

          <section className="card p-5">
            <h2 className="font-display text-lg font-bold">Shipments to Rheinstahl Handel (DE)</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {state?.shipments.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-chip px-3 py-2 text-sm num">
                  <span className="font-mono font-medium">{s.code}</span>
                  <span>{t(s.tonnes)} t · {s.month} · {t(s.see ?? 0, 2)} t/t</span>
                  <StatusPill status={s.status} />
                  {s.status === "failed" && s.verifier_note ? <span className="w-full text-xs text-bad">Verifier: {s.verifier_note}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
