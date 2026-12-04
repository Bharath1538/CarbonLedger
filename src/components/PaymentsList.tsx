"use client";

import type { PaymentsData } from "./usePayments";
import { cur, day } from "./usePayments";
import { Badge } from "./ui";

const link = "font-medium text-accent hover:underline";

/** Card payments and invoices as Stripe records them, with receipt / invoice links. */
export default function PaymentsList({ data, showFees = false }: { data: PaymentsData | null; showFees?: boolean }) {
  if (!data) return <p className="text-sm text-muted">Loading from Stripe…</p>;
  if (data.error) return <p className="text-sm text-bad">{data.error}</p>;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <span className="label">Card payments</span>
        {data.payments.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No card payments yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {data.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 py-2.5 text-sm num hover:bg-chip">
                <span className="min-w-[90px] font-semibold">{cur(p.amount, p.currency)}</span>
                {p.status === "succeeded" ? <Badge tone="ok">Succeeded</Badge> : <Badge tone="warn">{p.status}</Badge>}
                {p.card ? <span className="capitalize text-ink-2">{p.card}</span> : null}
                <span className="text-muted">{day(p.created)}</span>
                {showFees && p.fee != null && p.net != null ? (
                  <span className="text-ink-2">
                    Stripe fee {cur(p.fee, p.settlement_currency ?? p.currency)} · you receive <b className="font-semibold text-ink">{cur(p.net, p.settlement_currency ?? p.currency)}</b>
                    {p.available_on ? ` · available ${day(p.available_on)}` : ""}
                  </span>
                ) : null}
                {p.receipt_url ? (
                  <a className={`ml-auto ${link}`} href={p.receipt_url} target="_blank" rel="noopener">Receipt</a>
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
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {data.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 py-2.5 text-sm num hover:bg-chip">
                <span className="min-w-[90px] font-mono text-xs font-medium">{i.number ?? i.id}</span>
                {i.status === "paid" ? <Badge tone="ok">Paid</Badge> : <Badge tone={i.status === "open" ? "warn" : "neutral"}>{i.status ?? ""}</Badge>}
                <span className="text-ink-2">
                  {cur(i.subtotal)} − credit {cur(i.credits)} = due <b className="font-semibold text-ink">{cur(i.amount_due)}</b>
                </span>
                {i.paid_at ? <span className="text-muted">paid {day(i.paid_at)}</span> : null}
                <span className="ml-auto flex gap-3">
                  {i.hosted_invoice_url ? <a className={link} href={i.hosted_invoice_url} target="_blank" rel="noopener">Invoice</a> : null}
                  {i.invoice_pdf ? <a className={link} href={i.invoice_pdf} target="_blank" rel="noopener">PDF</a> : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
