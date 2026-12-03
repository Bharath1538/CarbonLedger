"use client";

import { useState } from "react";
import { useAppState, postJson } from "@/components/useAppState";
import { PageHead, StatusPill, SetupNeeded, shortHash, t } from "@/components/ui";
import { SOURCE_STREAMS } from "@/lib/cbam";

export default function VerifierPage() {
  const { state, refresh } = useAppState();
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<Record<number, { ok: boolean; text: string }>>({});

  if (state && !state.ready) return <SetupNeeded />;
  const queue = state?.shipments.filter((s) => s.status === "submitted") ?? [];
  const decided = state?.shipments.filter((s) => s.status !== "submitted") ?? [];

  async function act(id: number, action: "verify" | "reject") {
    setBusy(id);
    try {
      const body = action === "reject" ? { reason: reasons[id] ?? "" } : undefined;
      await postJson(`/api/shipments/${id}/${action}`, body);
      setMsg({ ...msg, [id]: { ok: true, text: action === "verify" ? "Approved. Meter event sent to Stripe." : "Rejected. Nothing billed." } });
      refresh();
    } catch (err) {
      setMsg({ ...msg, [id]: { ok: false, text: (err as Error).message } });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="Verifier · accredited CBAM auditor (independent of the mill)" title="Verification queue">
        Trace every number back to its document. Approval is blocked while any required document is missing. Only an approval creates a billable Stripe meter event.
      </PageHead>

      {queue.length === 0 ? <p className="card p-5 text-ink-2">Nothing waiting. Submitted shipments appear here.</p> : null}

      {queue.map((s) => {
        const a = state?.activity.find((x) => x.id === s.activity_id);
        if (!a) return null;
        const blocked = a.missing.length > 0;
        return (
          <section key={s.id} className="card min-w-0 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold">{s.code} · {t(s.tonnes)} t hot-rolled coil · {a.month}</h2>
              <StatusPill status={s.status} />
            </div>

            <div className="mt-4 grid gap-5 xl:grid-cols-2">
              <div className="min-w-0">
                <span className="label">Calculation</span>
                <table className="mt-2 w-full text-sm num">
                  <tbody>
                    {(Object.keys(SOURCE_STREAMS) as (keyof typeof SOURCE_STREAMS)[]).map((k) => (
                      <tr key={k} className="border-t border-line">
                        <td className="py-1.5">{SOURCE_STREAMS[k].label}</td>
                        <td className="text-right">{t(a[k])} t × {t(SOURCE_STREAMS[k].factor, 3)}</td>
                        <td className="text-right font-medium">{t(a[k] * SOURCE_STREAMS[k].factor)} t CO₂</td>
                      </tr>
                    ))}
                    <tr className="border-t border-line font-semibold">
                      <td className="py-1.5">Direct emissions ÷ {t(a.production_t)} t produced</td>
                      <td />
                      <td className="text-right">{t(a.see, 3)} t CO₂e/t</td>
                    </tr>
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted">Factors: IPCC 2006 defaults. Hover a source stream on the mill page to see each one.</p>
              </div>

              <div className="min-w-0">
                <span className="label">Evidence ({a.evidence.length} of 4)</span>
                <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                  {a.evidence.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-chip px-3 py-1.5">
                      <a className="text-accent underline-offset-2 hover:underline" href={`/api/evidence/${e.id}`} target="_blank" rel="noopener">{e.label}</a>
                      <span className="font-mono text-xs text-muted" title={e.sha256}>sha256 {shortHash(e.sha256)}</span>
                    </li>
                  ))}
                  {a.missing.map((m) => (
                    <li key={m.kind} className="flex items-center justify-between gap-2 rounded-lg px-3 py-1.5" style={{ background: "var(--bad-bg)", color: "var(--bad)" }}>
                      <span>{m.label}</span><span className="font-mono text-xs">MISSING</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-line pt-4">
              <button className="btn" disabled={blocked || busy === s.id} onClick={() => act(s.id, "verify")} title={blocked ? "A required document is missing" : ""}>
                Approve and bill {t(s.tonnes)} t
              </button>
              <label className="flex min-w-[240px] flex-1 flex-col gap-1">
                <span className="label">Reason for rejection</span>
                <input
                  id={`reason-${s.id}`}
                  className="input"
                  placeholder={blocked ? `${a.missing[0]?.label} missing for ${a.month}` : "What is wrong?"}
                  value={reasons[s.id] ?? ""}
                  onChange={(e) => setReasons({ ...reasons, [s.id]: e.target.value })}
                />
              </label>
              <button className="btn btn-danger" disabled={busy === s.id || (reasons[s.id] ?? "").trim().length < 5} onClick={() => act(s.id, "reject")}>
                Reject
              </button>
            </div>
            {blocked ? <p className="mt-2 text-sm text-bad">Approval blocked: {a.missing.map((m) => m.label).join(", ")} not on file.</p> : null}
            {msg[s.id] ? <p className={`mt-2 text-sm ${msg[s.id].ok ? "text-ok" : "text-bad"}`}>{msg[s.id].text}</p> : null}
          </section>
        );
      })}

      {decided.length ? (
        <section className="card p-5">
          <h2 className="font-display text-lg font-bold">Decided</h2>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {decided.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-chip px-3 py-2">
                <span className="font-mono font-medium">{s.code}</span>
                <span className="num">{t(s.tonnes)} t</span>
                <StatusPill status={s.status} />
                <span className="text-ink-2">{s.verifier_note}</span>
                {s.meter_event_identifier ? <span className="ml-auto font-mono text-xs text-muted">meter event: {s.meter_event_identifier}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
