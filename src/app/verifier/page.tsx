"use client";

import { useEffect, useMemo, useState } from "react";
import { useAppState, postJson } from "@/components/useAppState";
import { PageHead, StatusPill, SetupNeeded, t } from "@/components/ui";
import MonthDetail from "@/components/MonthDetail";

export default function VerifierPage() {
  const { state, refresh } = useAppState();
  const [selected, setSelected] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const queue = useMemo(() => state?.shipments.filter((s) => s.status === "submitted") ?? [], [state?.shipments]);
  const decided = state?.shipments.filter((s) => s.status !== "submitted") ?? [];
  useEffect(() => {
    if ((selected == null || !queue.some((q) => q.id === selected)) && queue.length) setSelected(queue[0].id);
  }, [queue, selected]);

  if (state && !state.ready) return <SetupNeeded />;
  const s = state?.shipments.find((x) => x.id === selected);
  const month = state?.months.find((m) => m.id === s?.month_id);

  async function act(action: "verify" | "reject") {
    if (!s) return;
    setBusy(true); setMsg(null);
    try {
      await postJson(`/api/shipments/${s.id}/${action}`, action === "reject" ? { reason } : undefined);
      setMsg({ ok: true, text: action === "verify" ? `${s.code} approved. Meter event sent to Stripe.` : `${s.code} rejected. Nothing billed.` });
      setReason("");
      refresh();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="Verifier · accredited CBAM auditor (independent of the mill)" title="Verification queue">
        Review the month&apos;s mass balance, trace numbers back to the uploaded exports, and check every decision the mill made on data gaps.
        Approval is blocked while the month has open issues. Only an approval creates a billable Stripe meter event.
      </PageHead>

      <section className="card p-5">
        <h2 className="font-display text-lg font-semibold">Waiting for review</h2>
        {queue.length === 0 ? <p className="mt-2 text-sm text-ink-2">Nothing waiting. Submitted shipments appear here.</p> : (
          <div className="mt-3 flex flex-wrap gap-2">
            {queue.map((q) => (
              <button
                key={q.id}
                onClick={() => { setSelected(q.id); setMsg(null); }}
                className="flex flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left text-sm"
                style={{ borderColor: q.id === selected ? "var(--accent)" : "var(--line)", background: "var(--surface)" }}
              >
                <span className="font-mono font-medium">{q.code}</span>
                <span className="text-xs text-muted">{q.mill_name}</span>
                <span className="text-ink-2 num">{t(q.tonnes)} t · {q.month}</span>
                <span className="text-xs" style={{ color: q.month_ready ? "var(--ok)" : "var(--bad)" }}>{q.month_ready ? "Data ready" : "Data not ready"}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {s && s.status === "submitted" && month ? (
        <>
          <section className="card p-5" style={{ borderColor: "var(--accent)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold">{s.code} · {t(s.tonnes)} t hot-rolled coil from {s.month}</h2>
              <StatusPill status={s.status} />
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <button className="btn" disabled={busy || !s.month_ready} onClick={() => act("verify")} title={s.month_ready ? "" : "The month has open data issues"}>
                Approve and bill {t(s.tonnes)} t
              </button>
              <label className="flex min-w-[240px] flex-1 flex-col gap-1">
                <span className="label">Reason for rejection</span>
                <input id="reject-reason" className="input" placeholder={s.month_ready ? "What is wrong?" : "e.g. Coking-coal stock survey missing; consumption not determinable"} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button className="btn btn-danger" disabled={busy || reason.trim().length < 5} onClick={() => act("reject")}>Reject</button>
            </div>
            {!s.month_ready ? <p className="mt-2 text-sm text-bad">Approval blocked: {s.month} has open blocking issues (see below).</p> : null}
            {msg ? <p className={`mt-2 text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p> : null}
          </section>
          <MonthDetail month={s.month} mode="verifier" version={month.updated_at} millId={s.mill_id} />
        </>
      ) : msg ? <p className={`text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p> : null}

      {decided.length ? (
        <section className="card p-5">
          <h2 className="font-display text-lg font-semibold">Decided</h2>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {decided.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-chip px-3 py-2">
                <span className="font-mono font-medium">{d.code}</span>
                <span className="num">{t(d.tonnes)} t · {d.month}</span>
                <StatusPill status={d.status} />
                <span className="min-w-0 text-ink-2">{d.verifier_note}</span>
                {d.meter_event_identifier ? <span className="ml-auto font-mono text-xs text-muted">meter event: {d.meter_event_identifier}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
