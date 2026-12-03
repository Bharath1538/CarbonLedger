import type Stripe from "stripe";
import { db, log } from "./db";
import { stripe } from "./stripe";
import { PRICING } from "./cbam";
import type { ImporterRow } from "./queries";

/**
 * Turn a paid commitment Checkout Session into a billing credit grant.
 * Called by the webhook (normal path) and by the return-from-Checkout reconcile (safety net).
 * Idempotent: the importer row and the Stripe idempotency key both prevent a second grant.
 */
export async function grantCommitmentCredit(session: Stripe.Checkout.Session): Promise<string | null> {
  if (session.metadata?.purpose !== "commitment" || session.payment_status !== "paid") return null;
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  const importer = db().prepare("SELECT * FROM importers WHERE stripe_customer_id = ?").get(customerId) as ImporterRow | undefined;
  if (!importer) return null;
  if (importer.credit_grant_id) return importer.credit_grant_id;

  const grant = await stripe().billing.creditGrants.create(
    {
      customer: importer.stripe_customer_id,
      name: "Annual commitment 2026",
      category: "paid",
      amount: { type: "monetary", monetary: { currency: PRICING.currency, value: PRICING.commitmentCents } },
      applicability_config: { scope: { price_type: "metered" } },
      metadata: { checkout_session: session.id },
    },
    { idempotencyKey: `grant_${session.id}` },
  );
  db().prepare("UPDATE importers SET commitment_paid = 1, credit_grant_id = ? WHERE id = ?").run(grant.id, importer.id);
  log("stripe", `Commitment paid; €${(PRICING.commitmentCents / 100).toLocaleString("en-GB")} credit granted (${grant.id})`);
  return grant.id;
}
