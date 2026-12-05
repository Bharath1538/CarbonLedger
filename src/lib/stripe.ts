import Stripe from "stripe";

let client: Stripe | undefined;

export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !key.startsWith("sk_test_")) {
    throw new Error("Set STRIPE_SECRET_KEY to a sandbox key (sk_test_...) in .env.local");
  }
  client ??= new Stripe(key);
  return client;
}

export const METER_EVENT_NAME = "tonnes_verified";
/** Second meter: euros of CBAM cost the importer saved on verified shipments (success fee). */
export const SAVINGS_METER_EVENT_NAME = "cbam_savings_eur";
