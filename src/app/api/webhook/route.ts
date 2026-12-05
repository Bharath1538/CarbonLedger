import Stripe from "stripe";
import { db, getSetting, log } from "@/lib/db";
import { stripe } from "@/lib/stripe";
import { PRICING } from "@/lib/cbam";
import type { ImporterRow } from "@/lib/queries";
import { grantCommitmentCredit } from "@/lib/billing";

export const dynamic = "force-dynamic";

const fmt = (cents: number | null | undefined) => `€${((cents ?? 0) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;

function importerByCustomer(customer: unknown): ImporterRow | undefined {
  const id = typeof customer === "string" ? customer : (customer as { id?: string } | null)?.id;
  if (!id) return undefined;
  return db().prepare("SELECT * FROM importers WHERE stripe_customer_id = ?").get(id) as ImporterRow | undefined;
}

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) return new Response("Webhook secret or signature missing", { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(await req.text(), signature, secret);
  } catch (err) {
    return new Response(`Signature check failed: ${(err as Error).message}`, { status: 400 });
  }

  const d = db();
  const already = d.prepare("SELECT 1 FROM webhook_events WHERE stripe_id = ?").get(event.id);
  if (already) return Response.json({ received: true, duplicate: true });

  let summary = "";
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.metadata?.purpose === "onboarding" || (session.payment_link && session.payment_link === getSetting("onboarding_link_id"))) {
        // One-off sale through the Payment Link: no credit, just record who bought a supplier readiness check.
        const buyer = session.customer_details?.name ?? session.customer_details?.email ?? "a customer";
        summary = `Payment Link paid: supplier readiness check ${fmt(session.amount_total)} by ${buyer}`;
        log("stripe", `New supplier onboarding bought via Payment Link (${fmt(session.amount_total)}, ${buyer})`);
        break;
      }
      summary = `Checkout paid: ${fmt(session.amount_total)}`;
      // Turn the prepayment into a credit that metered usage draws down.
      const grantId = await grantCommitmentCredit(session);
      if (grantId) summary += ` → credit grant ${grantId} (${fmt(PRICING.commitmentCents)})`;
      break;
    }
    case "billing.credit_grant.created": {
      const grant = event.data.object as Stripe.Billing.CreditGrant;
      summary = `Credit grant created: ${fmt(grant.amount.monetary?.value)}`;
      break;
    }
    case "invoice.finalized":
    case "invoice.paid":
    case "invoice.payment_succeeded": {
      const inv = event.data.object as Stripe.Invoice;
      const credits = (inv.total_pretax_credit_amounts ?? []).reduce((n, c) => n + (c.amount ?? 0), 0);
      summary = `Invoice ${inv.number ?? inv.id}: subtotal ${fmt(inv.subtotal)}, credits −${fmt(credits)}, due ${fmt(inv.amount_due)}, status ${inv.status}`;
      const importer = importerByCustomer(inv.customer);
      if (importer && inv.status === "paid" && !importer.report_unlocked) {
        d.prepare("UPDATE importers SET report_unlocked = 1 WHERE id = ?").run(importer.id);
        log("stripe", `Invoice ${inv.number ?? inv.id} paid → CBAM report unlocked for the importer`);
      }
      break;
    }
    default:
      summary = "";
  }

  d.prepare("INSERT OR IGNORE INTO webhook_events (stripe_id, type, summary, received_at) VALUES (?, ?, ?, ?)")
    .run(event.id, event.type, summary, new Date().toISOString());
  return Response.json({ received: true });
}
