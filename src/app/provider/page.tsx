"use client";

import { useAppState } from "@/components/useAppState";
import { usePayments, cur } from "@/components/usePayments";
import PaymentsList from "@/components/PaymentsList";
import { PageHead, Stat, SetupNeeded } from "@/components/ui";

export default function ProviderPage() {
  const { state } = useAppState();
  const { data, reload } = usePayments(state?.events.length);
  if (state && !state.ready) return <SetupNeeded />;
  const p = data && !data.error ? data.provider : null;
  const s = data && !data.error ? data.streams : null;
  const sum = (rows: { amount: number; currency: string }[]) =>
    rows.length ? rows.map((b) => cur(b.amount, b.currency)).join(" + ") : "–";

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="CarbonLedger · service provider view · live from Stripe" title="Have we been paid?">
        Two different things: the <b>cash</b> the importer paid by card (the €5,000 commitment, onboarding, any invoice balance), and the <b>usage</b> we earned: a platform fee per verified tonne plus a share of the CBAM cost the importer saved.
      </PageHead>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Cash collected" value={p ? cur(p.cash_collected) : "…"} sub="card payments that succeeded" />
        <Stat label="Usage earned" value={p ? cur(p.usage_billed) : "…"} sub="verified tonnes on paid invoices" />
        <Stat label="Prepaid, not yet used" value={p ? cur(p.credit_remaining) : "…"} sub="credit the importer still holds" />
        <Stat label="Stripe balance" value={p ? sum(p.balance_pending) : "…"} sub={p ? `pending · available now: ${sum(p.balance_available)}` : ""} />
      </div>

      <section className="card min-w-0 p-5">
        <h2 className="font-display text-lg font-semibold">Revenue by payment level</h2>
        <p className="mt-1 text-sm text-ink-2">Every level is a different Stripe product, all paid by the EU importer. Read live from Stripe.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm num">
            <thead className="text-left">
              <tr><th className="py-2">Level</th><th>Price</th><th>Stripe product</th><th className="text-right">So far</th></tr>
            </thead>
            <tbody>
              {[
                ["Annual commitment (prepaid)", "€5,000 a year, becomes credit", "Checkout + billing credit grant", s?.commitment],
                ["Platform fee", "€0.60 per verified tonne, €0.40 above 5,000 t a month", "Meter: tonnes_verified", s?.platform_fee],
                ["Success fee", "10% of CBAM saved up to €100,000 a month, 6% above", "Meter: cbam_savings_eur", s?.success_fee],
                ["New supplier onboarding", `€1,500 one-off per mill${s ? ` · ${s.onboarding_count} sold` : ""}`, "Payment Link", s?.onboarding],
              ].map(([name, price, product, amount]) => (
                <tr key={name as string} className="border-t border-line">
                  <td className="py-2 font-medium">{name}</td>
                  <td className="text-ink-2">{price}</td>
                  <td className="font-mono text-xs text-ink-2">{product}</td>
                  <td className="text-right font-semibold">{typeof amount === "number" ? cur(amount) : "…"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">Platform and success fees count once a billing period is closed (finalized invoices). Commitment credit pays those invoices first; the importer pays any rest by card on Stripe&apos;s invoice page.</p>
      </section>

      <section className="card p-5">
        <h2 className="font-display text-lg font-semibold">How the money reaches us</h2>
        <ol className="mt-3 grid gap-3 sm:grid-cols-4">
          {[
            ["Card charged", "Checkout charges the importer. Stripe sends checkout.session.completed, which grants the credit."],
            ["Pending balance", "Stripe holds the money, minus its fee, in our balance as pending."],
            ["Available", "On the date shown per payment, the money becomes available."],
            ["Payout", "Stripe pays out to our bank on the payout schedule set in the Dashboard. A real Indian account needs export details (purpose code)."],
          ].map(([h, t], i) => (
            <li key={h} className="flex min-w-0 flex-col gap-1 rounded-lg bg-chip p-3">
              <span className="text-xs font-semibold text-accent">Step {i + 1}</span>
              <b className="font-display">{h}</b>
              <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">{t}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted">
          Usage invoices paid from credit move no new cash. They record that we&apos;ve delivered service against the prepayment.
          The sandbox Dashboard shows the same records:{" "}
          <a className="text-accent underline" href="https://dashboard.stripe.com/test/payments" target="_blank" rel="noopener">Payments</a>,{" "}
          <a className="text-accent underline" href="https://dashboard.stripe.com/test/balance/overview" target="_blank" rel="noopener">Balance</a>,{" "}
          <a className="text-accent underline" href="https://dashboard.stripe.com/test/invoices" target="_blank" rel="noopener">Invoices</a>.
        </p>
      </section>

      <section className="card min-w-0 p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">Payments and invoices from Rheinstahl Handel</h2>
          <button className="btn btn-ghost" onClick={reload}>Refresh</button>
        </div>
        <PaymentsList data={data} showFees />
      </section>
    </div>
  );
}
