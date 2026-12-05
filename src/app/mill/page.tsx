"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAppState, postJson } from "@/components/useAppState";
import { PageHead, StatusPill, SetupNeeded, t } from "@/components/ui";
import MonthDetail, { MonthStatus } from "@/components/MonthDetail";
import CertReview from "@/components/CertReview";
import DataSource from "@/components/DataSource";
import type { CertRow } from "@/lib/datapack/pdfcert";

const SAMPLE_FILES = ["goods_receipts", "stock_statement", "lab_certificates", "gas_meter_daily", "production_log"].map(
  (k) => `kaveri_${k}_2026-12.csv`,
);

export default function MillPage() {
  const { state, refresh } = useAppState();
  const [selected, setSelected] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [certs, setCerts] = useState<CertRow[] | null>(null); // values read from PDFs, awaiting the mill's check
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ship, setShip] = useState({ code: "KS-2203", month: "", tonnes: "800", importerId: "" });
  const [shipMsg, setShipMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [countryMsg, setCountryMsg] = useState<string | null>(null);
  const [source, setSource] = useState<"upload" | "odoo" | "tally" | "sap">("upload");
  const [uploadInstead, setUploadInstead] = useState(false); // ERP connected, but the mill uploads this month's files itself
  const fileRef = useRef<HTMLInputElement>(null);

  const months = useMemo(() => state?.months ?? [], [state?.months]);
  const pdfs = useMemo(() => files.filter((f) => /\.pdf$/i.test(f.name)), [files]);
  useEffect(() => {
    if (!selected && months.length) setSelected(months.find((m) => !m.ready && m.see != null)?.month ?? months[0].month);
  }, [months, selected]);

  if (state && !state.ready) return <SetupNeeded />;
  const current = months.find((m) => m.month === selected);
  const readyMonths = months.filter((m) => m.ready);

  async function upload(sample: boolean) {
    setBusy(true); setImportMsg(null);
    try {
      let res: Response;
      if (sample) res = await fetch("/api/datapacks/sample", { method: "POST" });
      else if (pdfs.length && !certs) {
        // Step 1: the PDFs are read automatically (Groq); the mill checks the values before anything is imported.
        const fd = new FormData();
        pdfs.forEach((f) => fd.append("files", f));
        res = await fetch("/api/datapacks/extract", { method: "POST", body: fd });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        setCerts(data.rows);
        setImportMsg({ ok: true, text: `Read ${data.rows.length} certificate(s) from ${pdfs.length} PDF(s). Check them below, then import.` });
        return;
      } else {
        const fd = new FormData();
        files.forEach((f) => fd.append("files", f));
        if (certs) fd.append("labCerts", JSON.stringify(certs));
        res = await fetch("/api/datapacks", { method: "POST", body: fd });
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setImportMsg({ ok: true, text: `${data.month} imported: ${data.openIssues} issue(s) found.` });
      setSelected(data.month);
      setFiles([]);
      setCerts(null);
      if (fileRef.current) fileRef.current.value = "";
      refresh();
    } catch (e) {
      setImportMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function setCountry(country: string) {
    setCountryMsg(null);
    try {
      await postJson("/api/mill/country", { country });
      refresh();
    } catch (err) {
      setCountryMsg((err as Error).message);
    }
  }

  async function submitShipment(e: React.FormEvent) {
    e.preventDefault();
    setShipMsg(null);
    try {
      await postJson("/api/shipments", { code: ship.code, month: ship.month, tonnes: Number(ship.tonnes), importerId: Number(ship.importerId) });
      setShipMsg({ ok: true, text: `${ship.code} sent to the verifier.` });
      refresh();
    } catch (err) {
      setShipMsg({ ok: false, text: (err as Error).message });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow={`Mill · ${String(state?.mill?.name ?? "…")} · ${state?.rule.country ?? "…"} · integrated BF/BOF · CN 7208`} title="Month-end emissions data">
        Upload the exports your systems already produce. CarbonLedger reconciles them, flags what a verifier would reject, and builds the EU carbon mass balance.
      </PageHead>

      <section className="card flex flex-wrap items-center gap-3 p-4 text-sm">
        <label htmlFor="mill-country" className="font-bold">Country of origin</label>
        <select
          id="mill-country"
          className="rounded-lg border border-line bg-surface px-2 py-1"
          value={state?.rule.countryCode ?? ""}
          disabled={!state || state.shipments.some((s) => s.status === "verified")}
          onChange={(e) => setCountry(e.target.value)}
        >
          {state?.countries.map((c) => (
            <option key={c.code} value={c.code}>{c.name} ({t(c.value, 3)} t CO₂e/t)</option>
          ))}
        </select>
        <span className="text-muted">
          The EU default for this country is what your buyer pays on without verified data.
          {state?.shipments.some((s) => s.status === "verified") ? " Locked: shipments are already verified." : ""}
        </span>
        {countryMsg && <span role="alert" className="text-bad">{countryMsg}</span>}
      </section>

      <div className="grid gap-3 sm:grid-cols-3">
        {months.map((m) => (
          <button
            key={m.month}
            onClick={() => setSelected(m.month)}
            className={`card flex flex-col items-start gap-1.5 p-4 text-left ${selected === m.month ? "border-accent" : ""}`}
            style={selected === m.month ? { borderColor: "var(--accent)", boxShadow: "0 0 0 1px var(--accent)" } : undefined}
          >
            <span className="font-display text-lg font-semibold">{m.month}</span>
            <MonthStatus ready={Boolean(m.ready)} openIssues={m.open_issues} see={m.see} />
            <span className="text-sm text-ink-2 num">
              {m.see == null ? "Emissions per tonne: —" : `${t(m.see, 3)} t CO₂e/t`} · {t(m.hrc_t ?? 0, 0)} t coil
            </span>
          </button>
        ))}
      </div>

      <DataSource onSource={setSource} onImported={(m) => { refresh(); setSelected(m); }} onUploadInstead={() => {
        setUploadInstead(true);
        setTimeout(() => document.getElementById("upload-section")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      }} />

      {source === "upload" || uploadInstead ? (
      <section id="upload-section" className="card p-5">
        <h2 className="font-display text-lg font-semibold">Import a month-end data pack</h2>
        <p className="mt-1 text-sm text-ink-2">
          Five exports (CSV or Excel): ERP goods receipts, stockyard survey, lab certificates, gas-meter daily totals, production log.
          Lab certificates can also be PDFs: they are read automatically and you confirm every value before import.
          File names don&apos;t matter; each file is recognised by its columns and stored with a SHA-256 fingerprint.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input ref={fileRef} id="pack-files" type="file" multiple accept=".csv,text/csv,.xlsx,.xls,.pdf,application/pdf" className="text-sm" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setCerts(null); }} />
          <button className="btn" disabled={busy || files.length === 0} onClick={() => upload(false)}>
            {busy ? (pdfs.length && !certs ? "Reading PDFs…" : "Importing…")
              : pdfs.length && !certs ? `Read ${pdfs.length} PDF${pdfs.length === 1 ? "" : "s"}`
              : certs ? "Confirm values and import"
              : `Import ${files.length || ""} file${files.length === 1 ? "" : "s"}`}
          </button>
          <button className="btn btn-ghost" disabled={busy} onClick={() => upload(true)}>Import sample December pack</button>
        </div>
        {importMsg ? <p className={`mt-2 text-sm ${importMsg.ok ? "text-ok" : "text-bad"}`}>{importMsg.text}</p> : null}
        {certs ? <CertReview rows={certs} pdfs={pdfs} onChange={setCerts} /> : null}
        <p className="mt-3 text-xs text-muted">
          Sample December exports (demo data):{" "}
          {SAMPLE_FILES.map((f, i) => (
            <span key={f}>{i ? " · " : ""}<a className="text-accent underline-offset-2 hover:underline" href={`/api/sample/${f}`}>{f.replace("kaveri_", "").replace("_2026-12.csv", "")}</a></span>
          ))}
        </p>
      </section>
      ) : null}

      {selected ? <MonthDetail month={selected} mode="mill" version={current?.updated_at} onChanged={refresh} /> : null}

      <div className="grid gap-5 xl:grid-cols-2">
        <form onSubmit={submitShipment} className="card flex flex-col gap-3 p-5">
          <h2 className="font-display text-lg font-semibold">Submit a shipment for verification</h2>
          <p className="text-sm text-ink-2">Only months with no open issues can be submitted. The shipment takes that month&apos;s emissions per tonne.</p>
          <label className="flex flex-col gap-1"><span className="label">Sold to (EU importer)</span>
            <select id="ship-importer" className="input" value={ship.importerId} onChange={(e) => setShip({ ...ship, importerId: e.target.value })}>
              <option value="">Choose…</option>
              {state?.importers.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.city}, {i.country}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="flex flex-col gap-1"><span className="label">Code</span>
              <input id="ship-code" className="input" value={ship.code} onChange={(e) => setShip({ ...ship, code: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1"><span className="label">Month</span>
              <select id="ship-month" className="input" value={ship.month} onChange={(e) => setShip({ ...ship, month: e.target.value })}>
                <option value="">Choose…</option>
                {readyMonths.map((m) => <option key={m.month} value={m.month}>{m.month}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1"><span className="label">Tonnes</span>
              <input id="ship-tonnes" type="number" min="1" className="input" value={ship.tonnes} onChange={(e) => setShip({ ...ship, tonnes: e.target.value })} />
            </label>
          </div>
          <div className="flex items-center gap-3">
            <button className="btn" disabled={!ship.month || !ship.importerId}>Submit</button>
            {shipMsg ? <span className={`text-sm ${shipMsg.ok ? "text-ok" : "text-bad"}`}>{shipMsg.text}</span> : null}
          </div>
        </form>

        <section className="card p-5">
          <h2 className="font-display text-lg font-semibold">Shipments to Rheinstahl Handel (DE)</h2>
          <ul className="mt-3 flex flex-col gap-2">
            {state?.shipments.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-chip px-3 py-2 text-sm num">
                <span className="font-mono font-medium">{s.code}</span>
                <span>{t(s.tonnes)} t · {s.month} · {s.see == null ? "—" : `${t(s.see, 3)} t/t`}</span>
                <StatusPill status={s.status} />
                {s.status === "failed" && s.verifier_note ? <span className="w-full text-xs text-bad">Verifier: {s.verifier_note}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
