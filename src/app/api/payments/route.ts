import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import type Stripe from "stripe";
import { db, getSetting } from "@/lib/db";
import { stripe } from "@/lib/stripe";
import type { ImporterRow } from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * Money view for both sides, straight from Stripe (not from our own database):
 * - importer: card payments with receipts, and invoices with their paid status + PDF
 * - provider (CarbonLedger): Stripe fees, net received, account balance, credit consumed
 */
export async function GET(req: Request) {
  const limited = rateLimit(req, "payments");
  if (limited) return limited;
  const importer = db().prepare("SELECT * FROM importers ORDER BY id LIMIT 1").get() as ImporterRow | undefined;
  if (!importer) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  const s = stripe();
  try {
    const [charges, invoices, balance, credit] = await Promise.all([
      s.charges.list({ customer: importer.stripe_customer_id, limit: 10, expand: ["data.balance_transaction"] }),
      s.invoices.list({ customer: importer.stripe_customer_id, limit: 10 }),
      s.balance.retrieve(),
      s.billing.creditBalanceSummaries.retrieve({
        customer: importer.stripe_customer_id,
        filter: { type: "applicability_scope", applicability_scope: { price_type: "metered" } },
      }),
    ]);

    const payments = charges.data.map((c) => {
      const bt = c.balance_transaction as Stripe.BalanceTransaction | null;
      return {
        id: c.id,
        created: c.created,
        description: c.description,
        amount: c.amount,
        currency: c.currency,
        status: c.status,
        paid: c.paid,
        card: c.payment_method_details?.card ? `${c.payment_method_details.card.brand} •••• ${c.payment_method_details.card.last4}` : null,
        receipt_url: c.receipt_url,
        fee: bt?.fee ?? null,
        net: bt?.net ?? null,
        settlement_currency: bt?.currency ?? null,
        available_on: bt?.available_on ?? null,
      };
    });

    const invoiceRows = invoices.data
      .filter((i) => i.status !== "draft" || i.subtotal > 0)
      .map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        subtotal: i.subtotal,
        credits: (i.total_pretax_credit_amounts ?? []).reduce((n, c) => n + (c.amount ?? 0), 0),
        amount_due: i.amount_due,
        amount_paid: i.amount_paid,
        paid_at: i.status_transitions?.paid_at ?? null,
        hosted_invoice_url: i.hosted_invoice_url ?? null,
        invoice_pdf: i.invoice_pdf ?? null,
      }));

    const creditAvailable = credit.balances.reduce((n, b) => n + (b.available_balance.monetary?.value ?? 0), 0);
    const cashCollected = payments.filter((p) => p.paid && p.status === "succeeded").reduce((n, p) => n + p.amount, 0);
    const usageBilled = invoiceRows.filter((i) => i.status === "paid").reduce((n, i) => n + i.subtotal, 0);

    // Revenue by payment level, straight from Stripe objects.
    const succeeded = payments.filter((p) => p.paid && p.status === "succeeded");
    const commitmentCash = succeeded.filter((p) => /annual commitment/i.test(p.description ?? "")).reduce((n, p) => n + p.amount, 0);
    const billed = invoices.data.filter((i) => i.status === "paid" || i.status === "open");
    const lineSum = (re: RegExp) => billed.reduce((n, i) => n + i.lines.data.filter((l) => re.test(l.description ?? "")).reduce((m, l) => m + l.amount, 0), 0);
    const linkId = getSetting("onboarding_link_id");
    const onboarding = linkId
      ? (await s.checkout.sessions.list({ payment_link: linkId, status: "complete", limit: 100 })).data.filter((x) => x.payment_status === "paid")
      : [];

    return NextResponse.json({
      payments,
      invoices: invoiceRows,
      provider: {
        cash_collected: cashCollected, // card money received from the importer (EUR cents)
        usage_billed: usageBilled, // verified tonnes invoiced and settled (EUR cents)
        credit_remaining: creditAvailable, // prepaid but not yet used (EUR cents)
        balance_available: balance.available.map((b) => ({ amount: b.amount, currency: b.currency })),
        balance_pending: balance.pending.map((b) => ({ amount: b.amount, currency: b.currency })),
      },
      streams: {
        commitment: commitmentCash, // Checkout: prepaid annual commitment (becomes a credit grant)
        platform_fee: lineSum(/per tonne/i), // meter tonnes_verified, on finalized invoices
        success_fee: lineSum(/savings share/i), // meter cbam_savings_eur, on finalized invoices
        onboarding: onboarding.reduce((n, x) => n + (x.amount_total ?? 0), 0), // Payment Link sales
        onboarding_count: onboarding.length,
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
