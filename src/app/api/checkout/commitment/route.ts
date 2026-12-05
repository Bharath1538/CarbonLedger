import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { db, log } from "@/lib/db";
import { stripe } from "@/lib/stripe";
import { PRICING } from "@/lib/cbam";
import type { ImporterRow } from "@/lib/queries";

// Importer prepays the annual commitment by card. The webhook turns it into a billing credit.
export async function POST(req: Request) {
  const user = await requireRole("importer");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "payments");
  if (limited) return limited;
  const importer = db().prepare("SELECT * FROM importers WHERE id = ?").get(user.importer_id) as ImporterRow | undefined;
  if (!importer) return NextResponse.json({ error: "No importer on this account" }, { status: 400 });
  if (importer.commitment_paid) return NextResponse.json({ error: "Commitment already paid" }, { status: 409 });

  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    customer: importer.stripe_customer_id,
    billing_address_collection: "required",
    customer_update: { address: "auto", name: "auto" },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: PRICING.currency,
          unit_amount: PRICING.commitmentCents,
          product_data: {
            name: "CarbonLedger annual commitment 2026",
            description: "Prepaid credit for verified CBAM emissions data (export of services)",
          },
        },
      },
    ],
    payment_intent_data: { description: "CBAM emissions data service - annual commitment (export of services)" },
    metadata: { purpose: "commitment", importer_id: String(importer.id) },
    success_url: `${appUrl}/importer?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/importer?checkout=cancelled`,
  });
  log("importer", "Opened Stripe Checkout for the EUR 5,000 commitment");
  return NextResponse.json({ url: session.url });
}
