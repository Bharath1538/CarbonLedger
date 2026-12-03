import { NextResponse } from "next/server";
import Stripe from "stripe";
import { db, log } from "@/lib/db";
import { stripe } from "@/lib/stripe";
import type { ImporterRow } from "@/lib/queries";

// Demo shortcut: end the billing period now so judges see a real invoice.
// Plan A: reset the billing cycle anchor, which invoices usage accrued so far, then finalize.
// If this behaves differently in the sandbox, fall back to the invoice preview on screen.
export async function POST() {
  const importer = db().prepare("SELECT * FROM importers ORDER BY id LIMIT 1").get() as ImporterRow | undefined;
  if (!importer) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  const s = stripe();
  try {
    const sub = await s.subscriptions.update(importer.subscription_id, {
      billing_cycle_anchor: { type: "now" },
      proration_behavior: "none",
      expand: ["latest_invoice"],
    });
    let invoice = sub.latest_invoice as Stripe.Invoice | null;
    if (!invoice) return NextResponse.json({ error: "Stripe did not create an invoice" }, { status: 502 });
    if (invoice.status === "draft") invoice = await s.invoices.finalizeInvoice(invoice.id!);
    log("system", `Billing period closed → invoice ${invoice.number ?? invoice.id} (${invoice.status})`);
    return NextResponse.json({
      id: invoice.id,
      number: invoice.number,
      status: invoice.status,
      subtotal: invoice.subtotal,
      amount_due: invoice.amount_due,
      hosted_invoice_url: invoice.hosted_invoice_url,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
