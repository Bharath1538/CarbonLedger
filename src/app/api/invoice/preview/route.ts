import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { db } from "@/lib/db";
import { stripe } from "@/lib/stripe";
import type { ImporterRow } from "@/lib/queries";

export const dynamic = "force-dynamic";

// Upcoming invoice (what Stripe would bill today) plus the importer's remaining credit.
export async function GET(req: Request) {
  const user = await requireRole("importer");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "payments");
  if (limited) return limited;
  const importer = db().prepare("SELECT * FROM importers WHERE id = ?").get(user.importer_id) as ImporterRow | undefined;
  if (!importer) return NextResponse.json({ error: "No importer on this account" }, { status: 400 });
  const s = stripe();
  try {
    const [preview, balance] = await Promise.all([
      s.invoices.createPreview({ customer: importer.stripe_customer_id, subscription: importer.subscription_id }),
      s.billing.creditBalanceSummaries.retrieve({
        customer: importer.stripe_customer_id,
        filter: { type: "applicability_scope", applicability_scope: { price_type: "metered" } },
      }),
    ]);
    const credits = (preview.total_pretax_credit_amounts ?? []).reduce((n, c) => n + (c.amount ?? 0), 0);
    const available = balance.balances.reduce((n, b) => n + (b.available_balance.monetary?.value ?? 0), 0);
    return NextResponse.json({
      lines: preview.lines.data.map((l) => ({ description: l.description, quantity: l.quantity, amount: l.amount })),
      subtotal: preview.subtotal,
      credits,
      amount_due: preview.amount_due,
      period_end: preview.period_end,
      credit_available: available,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
