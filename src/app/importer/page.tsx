"use client";

import { useCallback, useEffect, useState } from "react";
import { useAppState, postJson } from "@/components/useAppState";
import { PageHead, Stat, StatusPill, SetupNeeded, money, t } from "@/components/ui";
import { usePayments } from "@/components/usePayments";
import PaymentsList from "@/components/PaymentsList";

interface Preview {
  lines: { description: string | null; quantity: number | null; amount: number }[];
  subtotal: number; credits: number; amount_due: number; credit_available: number; error?: string;
}
interface Closed { number: string | null; status: string; subtotal: number; amount_due: number; hosted_invoice_url: string | null; error?: string }

export default function ImporterPage() {
  const { state } = useAppState();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [closed, setClosed] = useState<Closed | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    const res = await fetch("/api/invoice/preview", { cache: "no-store" });
    setPreview(await res.json());
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("checkout");
    if (q === "success") {
      setBanner("Payment received. The credit appears once Stripe's webhook arrives (watch the panel on the right).");
      // Safety net: if the webhook hasn't granted the credit after a few seconds, confirm with Stripe directly.
      const sessionId = params.get("session_id") ?? undefined;
      setTimeout(() => { postJson("/api/checkout/reconcile", { session_id: sessionId }).catch(() => {}); }, 6000);
    }
    if (q === "cancelled") setBanner("Checkout cancelled. Nothing was charged.");
    if (params.get("onboarding") === "success") setBanner("Supplier readiness check paid through the Payment Link. Stripe's webhook records it in the panel on the right.");
    loadPreview();
  }, [loadPreview]);

  // Reload the invoice preview whenever something billable changes.
  const verifiedTonnes = state?.totals.verified_tonnes ?? 0;
  const paid = state?.importer?.commitment_paid ?? 0;
  useEffect(() => { loadPreview(); }, [verifiedTonnes, paid, loadPreview]);
  const { data: payData, reload: reloadPayments } = usePayments(`${state?.events.length}-${paid}-${state?.importer?.report_unlocked}`);

  if (state && !state.ready) return <SetupNeeded />;
  const imp = state?.importer;

  async function payCommitment() {
    setBusy("checkout");
    try {
      const { url } = await postJson("/api/checkout/commitment");
      window.location.href = url;
    } catch (err) {
      setBanner((err as Error).message);
      setBusy(null);
    }
  }

  async function closeMonth() {
    setBusy("close");
    try {
      setClosed(await postJson("/api/demo/close-month"));
    } catch (err) {
      setClosed({ error: (err as Error).message } as Closed);
    } finally {
      setBusy(null);
      loadPreview();
      reloadPayments();
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow={`Importer · ${state?.importer?.name ?? "…"} · ${state?.importer?.city ?? ""} · authorised CBAM declarant`} title="CBAM exposure and billing">
        Verified data replaces the EU default for that shipment. You pay CarbonLedger only on verified tonnes: a small platform fee per tonne plus a share of the CBAM cost you actually saved, drawn first from your prepaid commitment.
      </PageHead>

      {banner ? <p className="card px-4 py-3 text-sm" style={{ background: "var(--warn-bg)", color: "var(--warn)" }}>{banner}</p> : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Verified tonnes" value={`${t(verifiedTonnes)} t`} sub="billable through the Stripe meter" />
        <Stat label="CBAM saving (gross)" value={money(state?.totals.gross_saving_eur ?? 0)} sub="default + mark-up vs verified, 2026" />
        <Stat label="Our fee" value={money(state?.totals.service_fee_eur ?? 0, 2)}
          sub={`€${t(state?.totals.platform_fee_eur ?? 0, 2)} platform (€0.60/t) + €${t(state?.totals.success_fee_eur ?? 0, 2)} success fee (10% of savings, 6% above €100k/month)`} />
        <Stat label="Credit left" value={preview && !preview.error ? money(preview.credit_available / 100, 2) : "–"} sub={paid ? "from €5,000 commitment" : "pay the commitment to add credit"} />
      </div>

      <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold">Annual commitment</h2>
          <p className="text-sm text-ink-2">
            {paid
              ? `Paid. Stripe credit grant ${imp?.credit_grant_id} covers metered usage.`
              : "€5,000 prepaid by card through Stripe Checkout, turned into credit for verified tonnes. Test card: 4242 4242 4242 4242, any future date, any CVC."}
          </p>
        </div>
        {paid ? <StatusPill status="verified" /> : (
          <button className="btn" onClick={payCommitment} disabled={busy === "checkout"}>{busy === "checkout" ? "Opening Checkout…" : "Pay €5,000 with Checkout"}</button>
        )}
      </section>

      {state?.onboardingLinkUrl ? (
        <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="min-w-0 max-w-[62ch]">
            <h2 className="font-display text-lg font-semibold">Add another supplier mill</h2>
            <p className="text-sm text-ink-2">
              €1,500 one-off readiness check: we connect a new non-EU mill, run its first month-end data through the EU checks and prepare it for the verifier.
              Sold through a Stripe Payment Link, so your procurement team can also pay it from an email.
            </p>
          </div>
          <a className="btn btn-ghost" href={state.onboardingLinkUrl} target="_blank" rel="noopener">Pay €1,500 with Payment Link ↗</a>
        </section>
      ) : null}

      <section className="card min-w-0 p-5">
        <h2 className="font-display text-lg font-semibold">Your shipments, hot-rolled coil CN 7208</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm num">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-2">Shipment</th><th>Tonnes</th><th>Status</th><th>t CO₂e/t used</th><th>CBAM cost on defaults</th><th>CBAM cost, verified</th><th>You save</th><th>Our fee</th></tr>
            </thead>
            <tbody>
              {state?.shipments.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <td className="py-2"><span className="font-mono">{s.code}</span><div className="text-xs text-muted">{s.mill_name}</div></td>
                  <td>{t(s.tonnes)}</td>
                  <td><StatusPill status={s.status} /></td>
                  <td>{s.status === "verified" ? t(s.see ?? 0, 2) : `${t(state.rule.default_with_markup_2026, 2)} (default)`}</td>
                  <td>{money(s.cost_default_eur)}</td>
                  <td className={s.status === "verified" ? "font-semibold text-ok" : "text-muted"}>{s.cost_actual_eur != null ? `≈ ${money(s.cost_actual_eur)}` : "default applies"}</td>
                  <td className={s.gross_saving_eur > 0 ? "font-semibold text-ok" : "text-muted"}>{s.status === "verified" ? money(s.gross_saving_eur) : "—"}</td>
                  <td title={s.status === "verified" ? `€${t(s.platform_fee_eur, 2)} platform + €${t(s.success_fee_eur, 2)} success fee` : undefined}>{money(s.service_fee_eur, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          Cost on defaults = (4.28 × 1.10 − 0.975 × 1.37) × €75.36 per tonne, the official formula. The verified cost reuses the Column B benchmark, which is an approximation; with actual data the EU applies process-step benchmarks.
        </p>
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="card min-w-0 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold">Upcoming invoice (Stripe)</h2>
            <button className="btn btn-ghost" onClick={loadPreview}>Refresh</button>
          </div>
          {!preview ? <p className="mt-3 text-sm text-muted">Loading…</p> : preview.error ? (
            <p className="mt-3 text-sm text-bad">{preview.error}</p>
          ) : (
            <div className="mt-3 flex flex-col gap-2 text-sm num">
              {preview.lines.map((l, i) => (
                <div key={i} className="flex justify-between gap-3"><span className="min-w-0 text-ink-2">{l.description}</span><span>{money(l.amount / 100, 2)}</span></div>
              ))}
              <div className="flex justify-between border-t border-line pt-2"><span>Subtotal</span><span>{money(preview.subtotal / 100, 2)}</span></div>
              <div className="flex justify-between text-ok"><span>Commitment credit applied</span><span>−{money(preview.credits / 100, 2)}</span></div>
              <div className="flex justify-between font-semibold"><span>Amount due</span><span>{money(preview.amount_due / 100, 2)}</span></div>
              {state?.shipments.filter((s) => s.status === "failed").map((s) => (
                <div key={s.id} className="flex justify-between text-muted"><span>{s.code} ({t(s.tonnes)} t), rejected by verifier</span><span>not billed</span></div>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <button className="btn btn-ghost" onClick={closeMonth} disabled={busy === "close"}>{busy === "close" ? "Closing…" : "Close billing period now (demo)"}</button>
            {closed ? (closed.error ? <span className="text-sm text-bad">{closed.error}</span> : (
              <span className="text-sm text-ink-2">
                Invoice {closed.number ?? ""} · {closed.status} · due {money(closed.amount_due / 100, 2)}{" "}
                {closed.hosted_invoice_url && closed.status === "open" && closed.amount_due > 0 ? (
                  <a className="btn ml-1" href={closed.hosted_invoice_url} target="_blank" rel="noopener">Pay {money(closed.amount_due / 100, 2)} on Stripe&apos;s invoice page</a>
                ) : closed.hosted_invoice_url ? <a className="text-accent underline" href={closed.hosted_invoice_url} target="_blank" rel="noopener">open invoice</a> : null}
              </span>
            )) : null}
          </div>
          {closed && closed.status === "open" && closed.amount_due > 0 ? (
            <p className="mt-2 text-xs text-muted">The commitment credit covered part of the invoice. Pay the rest by card (4242 4242 4242 4242); Stripe sends invoice.paid and the CBAM report unlocks.</p>
          ) : null}
        </section>

        <section className="card min-w-0 p-5">
          <h2 className="font-display text-lg font-semibold">CBAM declaration data</h2>
          {imp?.report_unlocked ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm num">
                <thead className="text-left text-xs text-muted"><tr><th className="py-2">Shipment</th><th>CN</th><th>Origin</th><th>Tonnes</th><th>SEE (t/t)</th><th>Basis</th></tr></thead>
                <tbody>
                  {state?.shipments.map((s) => (
                    <tr key={s.id} className="border-t border-line">
                      <td className="py-2 font-mono">{s.code}</td><td>{s.cn_code}</td><td>{state.rule.countryCode}</td><td>{t(s.tonnes)}</td>
                      <td>{s.status === "verified" ? t(s.see ?? 0, 3) : t(state.rule.default_with_markup_2026, 3)}</td>
                      <td>{s.status === "verified" ? "Actual, verified" : "EU default + mark-up"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs text-muted">For your annual CBAM declaration (due 30 Sep 2027 for 2026 imports).</p>
            </div>
          ) : (
            <p className="mt-3 text-sm text-ink-2">
              Locked. It unlocks when Stripe confirms the invoice is paid (<code className="font-mono text-xs">invoice.paid</code> webhook).
            </p>
          )}
        </section>
      </div>

      <section className="card min-w-0 p-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">Payments and receipts</h2>
          <button className="btn btn-ghost" onClick={reloadPayments}>Refresh</button>
        </div>
        <p className="mb-3 text-sm text-ink-2">
          Your proof that each transaction went through, recorded by Stripe: a receipt for the card payment and a paid invoice (with PDF) for each billing period.
        </p>
        <PaymentsList data={payData} />
      </section>
    </div>
  );
}
