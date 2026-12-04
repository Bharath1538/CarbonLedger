"use client";

import type { PaymentsData } from "./usePayments";
import { cur, day } from "./usePayments";

function Pill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className="inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-xs font-medium"
      style={{ background: ok ? "var(--ok-bg)" : "var(--warn-bg)", color: ok ? "var(--ok)" : "var(--warn)" }}
    >
      {label}
    </span>
  );
}

/** Card payments and invoices as Stripe records them, with receipt / invoice links. */
export default function PaymentsList({ data, showFees = false }: { data: PaymentsData | null; showFees?: boolean }) {
  if (!data) return <p className="text-sm text-muted">Loading from Stripe…</p>;
  if (data.error) return <p className="text-sm text-bad">{data.error}</p>;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <span className="label">Card payments</span>
        {data.payments.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No card payments yet.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {data.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-chip px-3 py-2 text-sm num">
                <span className="font-semibold">{cur(p.amount, p.currency)}</span>
                <Pill ok={p.status === "succeeded"} label={p.status === "succeeded" ? "Paid" : p.status} />
                <span className="text-ink-2">{day(p.created)}</span>
                {p.card ? <span className="capitalize text-ink-2">{p.card}</span> : null}
                {showFees && p.fee != null && p.net != null ? (
                  <span className="text-ink-2">
                    Stripe fee {cur(p.fee, p.settlement_currency ?? p.currency)} · you receive <b className="text-ink">{cur(p.net, p.settlement_currency ?? p.currency)}</b>
                    {p.available_on ? ` · available ${day(p.available_on)}` : ""}
                  </span>
                ) : null}
                {p.receipt_url ? (
                  <a className="ml-auto text-accent underline-offset-2 hover:underline" href={p.receipt_url} target="_blank" rel="noopener">Receipt</a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <span className="label">Invoices</span>
        {data.invoices.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No invoices yet. One is issued when the billing period closes.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {data.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-chip px-3 py-2 text-sm num">
                <span className="font-mono font-medium">{i.number ?? i.id}</span>
                <Pill ok={i.status === "paid"} label={i.status === "paid" ? "Paid" : (i.status ?? "")} />
                <span className="text-ink-2">
                  {cur(i.subtotal)} − credit {cur(i.credits)} = due {cur(i.amount_due)}
                </span>
                {i.paid_at ? <span className="text-ink-2">paid {day(i.paid_at)}</span> : null}
                <span className="ml-auto flex gap-3">
                  {i.hosted_invoice_url ? <a className="text-accent underline-offset-2 hover:underline" href={i.hosted_invoice_url} target="_blank" rel="noopener">Invoice</a> : null}
                  {i.invoice_pdf ? <a className="text-accent underline-offset-2 hover:underline" href={i.invoice_pdf} target="_blank" rel="noopener">PDF</a> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
