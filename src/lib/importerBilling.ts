// Creates an EU importer's Stripe customer and metered subscription (used by setup and by registration).
import { getSetting } from "./db";
import { stripe } from "./stripe";

/** EU member states (ISO codes): importers of record under CBAM. */
export const EU_COUNTRIES: Record<string, string> = {
  AT: "Austria", BE: "Belgium", BG: "Bulgaria", HR: "Croatia", CY: "Cyprus", CZ: "Czechia", DK: "Denmark", EE: "Estonia",
  FI: "Finland", FR: "France", DE: "Germany", GR: "Greece", HU: "Hungary", IE: "Ireland", IT: "Italy", LV: "Latvia",
  LT: "Lithuania", LU: "Luxembourg", MT: "Malta", NL: "Netherlands", PL: "Poland", PT: "Portugal", RO: "Romania",
  SK: "Slovakia", SI: "Slovenia", ES: "Spain", SE: "Sweden",
};

export interface ImporterDetails { name: string; email: string; line1: string; city: string; postalCode: string; country: string }

/** Prices on every importer subscription: per-tonne platform fee and the share of CBAM savings (success fee). */
const subscriptionPrices = () => [getSetting("price_id"), getSetting("savings_price_id")];

export async function createImporterInStripe(d: ImporterDetails, prices: (string | undefined)[] = subscriptionPrices()) {
  if (prices.some((p) => !p)) throw new Error("Stripe prices not set up yet: run npm run setup");
  const s = stripe();
  // Stripe India export rules: customer name + address outside India + service description.
  const customer = await s.customers.create({
    name: d.name, email: d.email, description: "EU steel importer",
    address: { line1: d.line1, city: d.city, postal_code: d.postalCode, country: d.country },
    metadata: { app: "carbonledger" },
  });
  const sub = await s.subscriptions.create({
    customer: customer.id, items: prices.map((price) => ({ price: price! })), collection_method: "send_invoice", days_until_due: 30,
    description: "CBAM emissions data service (export of services)", metadata: { app: "carbonledger" },
  });
  return { customerId: customer.id, subscriptionId: sub.id };
}
