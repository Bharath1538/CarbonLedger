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
  const sum = (rows: { amount: number; currency: string }[]) =>
    rows.length ? rows.map((b) => cur(b.amount, b.currency)).join(" + ") : "–";

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="CarbonLedger · service provider view · live from Stripe" title="Have we been paid?">
        Two different things: the <b>cash</b> the importer paid by card (the €5,000 commitment), and the <b>usage</b> we earned as verified tonnes draw that prepayment down.
      </PageHead>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Cash collected" value={p ? cur(p.cash_collected) : "…"} sub="card payments that succeeded" />
        <Stat label="Usage earned" value={p ? cur(p.usage_billed) : "…"} sub="verified tonnes on paid invoices" />
        <Stat label="Prepaid, not yet used" value={p ? cur(p.credit_remaining) : "…"} sub="credit the importer still holds" />
        <Stat label="Stripe balance" value={p ? sum(p.balance_pending) : "…"} sub={p ? `pending · available now: ${sum(p.balance_available)}` : ""} />
      </div>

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
