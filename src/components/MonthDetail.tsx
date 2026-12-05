"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import type { Issue, MaterialLine, MonthResult, NoteSource, Resolution, TraceRow } from "@/lib/datapack/engine";
import { postJson } from "./useAppState";
import { shortHash, t } from "./ui";

interface MonthData {
  month: string;
  importedAt: string;
  files: { id: number; kind: string; filename: string; sha256: string; rows: number }[];
  resolutions: Resolution[];
  result: MonthResult;
  error?: string;
}

const FILE_LABEL: Record<string, string> = {
  goods_receipts: "ERP goods receipts",
  stock_statement: "Stockyard survey",
  lab_certificates: "Lab certificates",
  gas_meter_daily: "Gas meter (historian)",
  production_log: "Production log",
  lab_certificate_pdf: "Lab certificate (PDF)",
};
const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

export function MonthStatus({ ready, openIssues, see }: { ready: boolean; openIssues: number; see: number | null }) {
  const [bg, fg, label] = ready
    ? ["var(--ok-bg)", "var(--ok)", "Ready for verification"]
    : see == null
      ? ["var(--bad-bg)", "var(--bad)", "Cannot be calculated"]
      : ["var(--warn-bg)", "var(--warn)", `${openIssues} issue${openIssues === 1 ? "" : "s"} to resolve`];
  return <span className="inline-block whitespace-nowrap badge" style={{ background: bg, color: fg }}>{label}</span>;
}

const ROW_STATUS: Record<TraceRow["status"], [string, string]> = {
  included: ["var(--chip)", "var(--ink-2)"],
  excluded: ["var(--bad-bg)", "var(--bad)"],
  corrected: ["var(--warn-bg)", "var(--warn)"],
  estimated: ["var(--warn-bg)", "var(--warn)"],
  missing: ["var(--bad-bg)", "var(--bad)"],
};

const NOTE_BY: Record<NoteSource, string> = { mill: "", ai: "note drafted by AI, approved by the mill", ai_edited: "note drafted by AI, edited by the mill" };

function IssueCard({ issue, month, mode, onResolve, busy }: { issue: Issue; month: string; mode: "mill" | "verifier"; onResolve: (i: Issue, action: string, note: string, source: NoteSource) => void; busy: boolean }) {
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<{ text: string; action: string } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [draftErr, setDraftErr] = useState<string | null>(null);
  const r = issue.resolution;
  const chosen = r ? issue.actions.find((a) => a.id === r.action) : undefined;
  const tone = r ? "var(--ok)" : issue.severity === "blocking" ? "var(--bad)" : "var(--warn)";
  const primary = issue.actions[0];
  const draftFor = issue.actions.find((a) => a.id === draft?.action);

  async function draftNote() {
    setDrafting(true); setDraftErr(null);
    try {
      const res = await postJson(`/api/datapacks/${month}/draft-note`, { key: issue.key, action: primary.id });
      setNote(res.note);
      setDraft({ text: res.note, action: primary.id });
    } catch (e) {
      setDraftErr((e as Error).message);
    } finally {
      setDrafting(false);
    }
  }
  // Who wrote the note: the mill, or an AI draft the mill approved as is / edited.
  const sourceFor = (action: string): NoteSource =>
    !draft || !note.trim() ? "mill" : note.trim() === draft.text.trim() && action === draft.action ? "ai" : "ai_edited";
  return (
    <li className="rounded-lg border border-line bg-surface p-3" style={{ borderLeft: `3px solid ${tone}` }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <b className="min-w-0 text-sm">{issue.title}</b>
        <span className="font-mono text-xs" style={{ color: tone }}>{r ? "RESOLVED" : issue.severity === "blocking" ? "BLOCKING" : "WARNING"}</span>
      </div>
      <p className="mt-1 text-sm text-ink-2">{issue.detail}</p>
      {issue.rule ? <p className="mt-1 text-xs text-muted">Rule: {issue.rule}</p> : null}
      {r ? (
        <p className="mt-2 rounded-md bg-chip px-2.5 py-1.5 text-xs text-ink-2">
          <b className="text-ink">{chosen?.label}</b> ({chosen?.detail}) · decided by {r.actor} {when(r.at)}
          {r.note ? <> · &ldquo;{r.note}&rdquo;</> : null}
          {r.note && r.note_source && r.note_source !== "mill" ? (
            <span className="badge ml-1.5 align-middle" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>AI</span>
          ) : null}
          {r.note && r.note_source && r.note_source !== "mill" ? <span className="text-muted"> {NOTE_BY[r.note_source]}</span> : null}
        </p>
      ) : mode === "mill" && issue.actions.length ? (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {issue.actions.map((a) => (
              <button key={a.id} className={a === primary ? "btn" : "btn btn-ghost"} disabled={busy || drafting} title={a.detail} onClick={() => onResolve(issue, a.id, note, sourceFor(a.id))}>
                {a.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <textarea id={`note-${issue.key}`} rows={draft ? 3 : 1} maxLength={300} className="input min-w-[220px] flex-1 resize-y"
              placeholder="Note for the verifier (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn btn-ghost" disabled={busy || drafting} onClick={draftNote}
              title={`Draft a note for "${primary.label}" from this month's data. You check and edit it before it is recorded.`}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M8 1.5 9.3 5.7 13.5 7 9.3 8.3 8 12.5 6.7 8.3 2.5 7l4.2-1.3L8 1.5ZM13 11.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5.5-1.5Z" />
              </svg>
              {drafting ? "Drafting…" : draft ? "Draft again" : "Draft note with AI"}
            </button>
          </div>
          {draft ? (
            <p className="text-xs text-ink-2">
              <span className="badge mr-1 align-middle" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>AI draft</span>
              Written for <b>{draftFor?.label}</b> from this month&apos;s data; every number was checked against it. Read it, edit if needed, then record your decision. The verifier will see that it was AI-drafted.
            </p>
          ) : null}
          {draftErr ? <p className="text-xs text-bad">{draftErr}</p> : null}
        </div>
      ) : mode === "mill" && issue.severity === "blocking" ? (
        <p className="mt-2 text-xs text-bad">Can&apos;t be fixed here. Upload a corrected export.</p>
      ) : null}
    </li>
  );
}

function TraceTable({ line }: { line: MaterialLine }) {
  const [all, setAll] = useState(false);
  const rows = all ? line.rows : line.rows.filter((r) => r.status !== "included").concat(line.rows.filter((r) => r.status === "included").slice(0, 8));
  return (
    <div className="flex flex-col gap-3 bg-chip/60 px-3 py-3">
      <div className="text-xs text-ink-2">
        <b className="text-ink">Quantity:</b> {line.material.quantitySource} · <b className="text-ink">Carbon:</b> {line.material.carbonSource}
      </div>
      {line.rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-xs num">
            <thead className="text-left text-muted">
              <tr><th className="py-1">GR no.</th><th>Date</th><th>Vendor</th><th className="text-right">Qty</th><th>UoM</th><th className="text-right">Counted</th><th>Lot</th><th>Ticket / rake</th><th>Status</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.gr_no} className="border-t border-line">
                  <td className="py-1 font-mono">{r.gr_no}</td><td>{r.date}</td><td className="max-w-[200px] truncate">{r.vendor}</td>
                  <td className="text-right">{r.qty == null ? "—" : t(r.qty, r.uom === "KG" || r.uom === "NM3" ? 0 : 2)}</td><td>{r.uom}</td>
                  <td className="text-right font-medium">{t(r.qty_t, line.material.unit === "Nm3" ? 0 : 2)}</td><td className="max-w-[160px] truncate">{r.lot}</td><td className="font-mono">{r.ticket}</td>
                  <td><span className="rounded px-1.5 py-0.5 font-mono" style={{ background: ROW_STATUS[r.status][0], color: ROW_STATUS[r.status][1] }}>{r.status}</span>{r.note ? <span className="ml-1 text-muted">{r.note}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {line.rows.length > rows.length ? (
            <button className="mt-1 text-xs text-accent underline" onClick={() => setAll(true)}>Show all {line.rows.length} receipts</button>
          ) : null}
        </div>
      ) : null}
      {line.opening_t != null ? (
        <p className="text-xs text-ink-2 num">
          Consumption = receipts {t(line.receipts_t ?? 0, 2)} + opening stock {t(line.opening_t, 2)} − closing stock {t(line.closing_t ?? 0, 2)} = <b className="text-ink">{t(line.quantity ?? 0, 2)} t</b>
        </p>
      ) : null}
      {line.certs.length ? (
        <div className="flex flex-wrap gap-2 text-xs">
          {line.certs.map((c, i) => (
            <span key={i} className="rounded-md border border-line bg-surface px-2 py-1" style={c.substituted ? { borderColor: "var(--warn)", color: "var(--warn)" } : undefined}>
              {c.cert_no} · lot {c.lot === "*" ? "composite" : c.lot} · <b>{c.value}{line.material.basis === "pct" ? "%" : " kg C/Nm³"}</b> · {c.lab}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function MonthDetail({ month, mode, version, onChanged, millId }: {
  month: string; mode: "mill" | "verifier"; version?: string; onChanged?: () => void;
  /** Which mill's month (verifier); a mill account always sees its own. */
  millId?: number;
}) {
  const [data, setData] = useState<MonthData | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/datapacks/${month}${millId ? `?mill=${millId}` : ""}`, { cache: "no-store" });
    setData(await res.json());
  }, [month, millId]);
  useEffect(() => { load(); }, [load, version]);

  async function resolve(issue: Issue, action: string, note: string, noteSource: NoteSource) {
    setBusy(true); setErr(null);
    try {
      await postJson(`/api/datapacks/${month}/resolve`, { key: issue.key, action, note, noteSource });
      await load();
      onChanged?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <div className="card p-5 text-sm text-muted">Loading {month}…</div>;
  if (data.error) return <div className="card p-5 text-sm text-bad">{data.error}</div>;
  const r = data.result;
  const issues = [...r.issues].sort((a, b) => Number(Boolean(a.resolution)) - Number(Boolean(b.resolution)) || (a.severity === "blocking" ? -1 : 1));
  const inputs = r.lines.filter((l) => l.material.role !== "output");
  const outputs = r.lines.filter((l) => l.material.role === "output");

  const lineRow = (l: MaterialLine) => {
    const isOpen = open === l.material.code;
    const unit = l.material.unit === "Nm3" ? "Nm³" : "t";
    const d = l.material.unit === "Nm3" ? 0 : 1;
    return (
      <Fragment key={l.material.code}>
        <tr className="cursor-pointer border-t border-line hover:bg-chip" onClick={() => setOpen(isOpen ? null : l.material.code)} aria-expanded={isOpen}>
          <td className="py-2"><span className="mr-1 inline-block w-3 text-muted">{isOpen ? "▾" : "▸"}</span>{l.material.name}</td>
          <td className="text-right">{l.receipts_t == null ? "" : `${t(l.receipts_t, d)}`}</td>
          <td className="text-right">{l.quantity == null ? <span className="text-bad">missing</span> : `${t(l.quantity, d)} ${unit}`}</td>
          <td className="text-right">{l.carbonValue == null ? <span className="text-bad">—</span> : l.material.basis === "pct" ? `${t(l.carbonValue, 2)}%` : `${t(l.carbonValue, 3)} kg/Nm³`}</td>
          <td className="text-right">{l.carbon_t == null ? "—" : t(l.carbon_t, 1)}</td>
          <td className={`text-right font-medium ${l.co2_t != null && l.co2_t < 0 ? "text-ok" : ""}`}>{l.co2_t == null ? "—" : t(l.co2_t, 0)}</td>
        </tr>
        {isOpen ? <tr><td colSpan={6} className="p-0"><TraceTable line={l} /></td></tr> : null}
      </Fragment>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="label">Month-end data pack · imported {when(data.importedAt)}</span>
            <h2 className="font-display text-2xl font-semibold">{month}</h2>
          </div>
          <MonthStatus ready={r.ready} openIssues={r.openBlocking} see={r.see} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Hot-rolled coil", `${t(r.hrc_t, 0)} t`],
            ["Direct CO₂ (mass balance)", r.complete ? `${t(r.co2_t, 0)} t` : "—"],
            ["Emissions per tonne", r.see == null ? "—" : `${t(r.see, 3)} t`],
            ["Decisions recorded", String(r.issues.filter((i) => i.resolution).length)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-chip px-3 py-2">
              <div className="label">{k}</div>
              <div className="font-display text-xl font-semibold num">{v}</div>
            </div>
          ))}
        </div>
        {r.complete ? (
          <p className="mt-3 font-mono text-xs text-ink-2 num">
            CO₂ = 44/12 × (carbon in {t(r.carbonIn_t, 1)} t − carbon out {t(r.carbonOut_t, 1)} t) = {t(r.co2_t, 0)} t ÷ {t(r.hrc_t, 0)} t coil = {r.see != null ? t(r.see, 3) : "—"} t CO₂e/t
          </p>
        ) : null}
      </section>

      <section className="card p-5">
        <h3 className="font-display text-lg font-semibold">
          {mode === "mill" ? "Data issues to resolve" : "Data issues and the mill's decisions"} ({r.issues.length})
        </h3>
        {err ? <p className="mt-2 text-sm text-bad">{err}</p> : null}
        {issues.length === 0 ? <p className="mt-2 text-sm text-ok">No issues found in the exports.</p> : (
          <ul className="mt-3 flex flex-col gap-2">{issues.map((i) => <IssueCard key={i.key} issue={i} month={month} mode={mode} onResolve={resolve} busy={busy} />)}</ul>
        )}
        <div className="mt-4">
          <span className="label">Cross-checks</span>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {r.checks.map((c) => (
              <li key={c.label} className="flex flex-wrap gap-2">
                <span style={{ color: c.ok ? "var(--ok)" : "var(--bad)" }}>{c.ok ? "✓" : "✗"}</span>
                <b>{c.label}</b><span className="text-ink-2 num">{c.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="card min-w-0 p-5">
        <h3 className="font-display text-lg font-semibold">Carbon mass balance</h3>
        <p className="mt-1 text-sm text-ink-2">EU method for iron and steel: all carbon in minus carbon leaving in products. Click a material to see the source rows behind its number.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm num">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-2">Carbon in</th><th className="text-right">Received</th><th className="text-right">Consumed</th><th className="text-right">Carbon content</th><th className="text-right">t C</th><th className="text-right">t CO₂</th></tr>
            </thead>
            <tbody>{inputs.map(lineRow)}</tbody>
            <thead className="text-left text-xs text-muted">
              <tr><th className="pt-4 pb-2">Carbon out</th><th /><th className="text-right">Output</th><th /><th /><th /></tr>
            </thead>
            <tbody>{outputs.map(lineRow)}</tbody>
          </table>
        </div>
      </section>

      <section className="card p-5">
        <h3 className="font-display text-lg font-semibold">Source exports (as uploaded)</h3>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {data.files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-chip px-3 py-2 text-sm">
              <span className="min-w-0">
                <b>{FILE_LABEL[f.kind] ?? f.kind}</b> · {f.rows} rows<br />
                <a className="text-xs text-accent underline-offset-2 hover:underline" href={`/api/files/${f.id}`} target="_blank" rel="noopener">{f.filename}</a>
              </span>
              <span className="font-mono text-xs text-muted" title={f.sha256}>sha256 {shortHash(f.sha256)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
