/**
 * One-time setup: creates the Stripe sandbox objects and seeds the local database.
 *
 *   npm run setup           # create anything missing, keep existing data
 *   npm run setup -- --reset  # clear demo data + uploads and start the demo fresh
 *
 * Demo data: Kaveri Steel's October pack (blocked: stock survey missing) and November pack
 * (two data issues, resolved) are imported from the synthetic generator. December is uploaded live.
 *
 * Stripe objects created (sandbox only):
 *   Billing Meter "tonnes_verified" (sum) -> metered, graduated tiered EUR price (platform fee per tonne)
 *   Billing Meter "cbam_savings_eur" (sum) -> metered, graduated share of euros saved (success fee)
 *   Payment Link: one-off readiness check for a new supplier mill
 *   Customer (German importer, address outside India) -> subscription with both prices (send_invoice, net 30)
 */
import fs from "node:fs";
import Stripe from "stripe";
import path from "node:path";
import { db, DATA_DIR, UPLOAD_DIR, getSetting, setSetting, log } from "../src/lib/db";
import { stripe, METER_EVENT_NAME, SAVINGS_METER_EVENT_NAME } from "../src/lib/stripe";
import { PRICING, SUCCESS_FEE } from "../src/lib/cbam";
import { generatePack, type Scenario } from "../src/lib/datapack/generate";
import { importPack, resolveIssue } from "../src/lib/datapack/store";

const RESET = process.argv.includes("--reset");
const PRICE_LOOKUP_KEY = "cbam_verified_tonnes_eur_v1";
const SAVINGS_PRICE_LOOKUP_KEY = "cbam_savings_share_eur_v1";

async function ensureMeter(eventName = METER_EVENT_NAME, displayName = "Verified tonnes"): Promise<string> {
  const s = stripe();
  const existing = await s.billing.meters.list({ status: "active", limit: 100 });
  const found = existing.data.find((m) => m.event_name === eventName);
  if (found) return found.id;
  const meter = await s.billing.meters.create({
    display_name: displayName,
    event_name: eventName,
    default_aggregation: { formula: "sum" },
    customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
    value_settings: { event_payload_key: "value" },
  });
  return meter.id;
}

async function ensurePrice(meterId: string): Promise<string> {
  const s = stripe();
  const existing = await s.prices.list({ lookup_keys: [PRICE_LOOKUP_KEY], active: true, limit: 1 });
  if (existing.data[0]) return existing.data[0].id;
  const product = await s.products.create({
    name: "CBAM verified emissions data (per tonne)",
    description: "Verifier-approved embedded emissions data per tonne of CBAM goods. Export of services.",
  });
  const price = await s.prices.create({
    product: product.id,
    currency: PRICING.currency,
    lookup_key: PRICE_LOOKUP_KEY,
    nickname: "Per verified tonne (graduated)",
    recurring: { interval: "month", usage_type: "metered", meter: meterId },
    billing_scheme: "tiered",
    tiers_mode: "graduated",
    tiers: [
      { up_to: PRICING.tierCapTonnes, unit_amount: PRICING.tier1Cents },
      { up_to: "inf", unit_amount: PRICING.tier2Cents },
    ],
  });
  return price.id;
}

/** Success fee: graduated share of euros saved (meter value = whole euros), e.g. 10 cents per euro = 10%. */
async function ensureSavingsPrice(meterId: string): Promise<string> {
  const s = stripe();
  const existing = await s.prices.list({ lookup_keys: [SAVINGS_PRICE_LOOKUP_KEY], active: true, limit: 1 });
  if (existing.data[0]) return existing.data[0].id;
  const product = await s.products.create({
    name: "CBAM savings share (success fee)",
    description: "Share of the CBAM cost avoided on verified shipments: verified actual emissions instead of the EU default + mark-up. Export of services.",
  });
  const price = await s.prices.create({
    product: product.id,
    currency: PRICING.currency,
    lookup_key: SAVINGS_PRICE_LOOKUP_KEY,
    nickname: `${SUCCESS_FEE.tier1Pct}% of savings up to €${SUCCESS_FEE.tierCapEur.toLocaleString("en-GB")}, ${SUCCESS_FEE.tier2Pct}% above`,
    recurring: { interval: "month", usage_type: "metered", meter: meterId },
    billing_scheme: "tiered",
    tiers_mode: "graduated",
    tiers: [
      { up_to: SUCCESS_FEE.tierCapEur, unit_amount_decimal: Stripe.Decimal.from(SUCCESS_FEE.tier1Pct) },
      { up_to: "inf", unit_amount_decimal: Stripe.Decimal.from(SUCCESS_FEE.tier2Pct) },
    ],
  });
  return price.id;
}

/** One-off fee to onboard another supplier mill, sold as a shareable Stripe Payment Link. */
async function ensureOnboardingLink(): Promise<{ id: string; url: string }> {
  const s = stripe();
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";
  const product = await s.products.create({
    name: "New supplier mill: CBAM readiness check",
    description: "One-off: connect a new non-EU supplier mill, check its first month-end data pack against EU rules, and prepare it for an accredited verifier. Export of services.",
  });
  const price = await s.prices.create({ product: product.id, currency: PRICING.currency, unit_amount: SUCCESS_FEE.onboardingCents });
  const link = await s.paymentLinks.create({
    line_items: [{ price: price.id, quantity: 1 }],
    billing_address_collection: "required",
    metadata: { purpose: "onboarding", app: "carbonledger" },
    payment_intent_data: { description: "CBAM readiness check for a new supplier mill (export of services)", metadata: { purpose: "onboarding" } },
    after_completion: { type: "redirect", redirect: { url: `${appUrl}/importer?onboarding=success` } },
  });
  return { id: link.id, url: link.url };
}

/** Existing subscriptions (set up before the success fee existed) get the savings price added. */
async function ensureSubscriptionHasPrice(subscriptionId: string, priceId: string) {
  const s = stripe();
  const items = await s.subscriptionItems.list({ subscription: subscriptionId, limit: 20 });
  if (items.data.some((i) => i.price.id === priceId)) return false;
  await s.subscriptionItems.create({ subscription: subscriptionId, price: priceId });
  return true;
}

async function createImporterInStripe(priceIds: string[]) {
  const s = stripe();
  // Stripe India export rules: customer name + address outside India + service description.
  const customer = await s.customers.create({
    name: "Rheinstahl Handel GmbH (demo)",
    email: "accounts@rheinstahl-handel.example",
    description: "EU steel importer (fictional demo customer)",
    address: { line1: "Am Sandtorkai 1", city: "Hamburg", postal_code: "20457", country: "DE" },
    metadata: { app: "carbonledger" },
  });
  const sub = await s.subscriptions.create({
    customer: customer.id,
    items: priceIds.map((price) => ({ price })),
    collection_method: "send_invoice",
    days_until_due: 30,
    description: "CBAM emissions data service (export of services)",
    metadata: { app: "carbonledger" },
  });
  return { customerId: customer.id, subscriptionId: sub.id };
}

// Notes the mill's data team records when it resolves the November issues (shown to the verifier).
const SEED_NOTES: Record<string, string> = {
  DUPLICATE: "Stores confirmed: ERP timed out and the same truck was re-posted.",
  METER_GAP: "Historian lost comms with NG-MAIN-01; filled per monitoring plan (data-gap procedure).",
};

function importGenerated(millId: number, month: string, scenario: Scenario) {
  const files = Object.entries(generatePack(month, scenario)).map(([kind, csv]) => ({
    filename: `kaveri_${kind}_${month}.csv`,
    content: Buffer.from(csv, "utf8"),
  }));
  return importPack(millId, files, "mill");
}

function seedDemoData(importer: { customerId: string; subscriptionId: string }) {
  const d = db();
  const importerId = Number(
    d.prepare("INSERT INTO importers (name, city, country, stripe_customer_id, subscription_id) VALUES (?, ?, ?, ?, ?)")
      .run("Rheinstahl Handel GmbH", "Hamburg", "DE", importer.customerId, importer.subscriptionId).lastInsertRowid,
  );
  const millId = Number(
    d.prepare("INSERT INTO mills (name, city, country, cn_code, route) VALUES (?, ?, ?, ?, ?)")
      .run("Kaveri Steel Ltd", "Jamshedpur", "IN", "7208", "C (BF/BOF)").lastInsertRowid,
  );

  // October: coking-coal stockyard survey missing -> cannot be calculated or verified.
  importGenerated(millId, "2026-10", "oct");
  // November: two data problems, both resolved by the mill with notes -> ready for verification.
  const nov = importGenerated(millId, "2026-11", "nov");
  for (const issue of nov.result.issues.filter((i) => i.actions.length)) {
    resolveIssue(nov.packId, issue.key, issue.actions[0].id, "mill", SEED_NOTES[issue.code] ?? "");
  }
  // December is left for the live demo: upload sample-data/2026-12 on the Mill screen.

  const monthId = (month: string) => (d.prepare("SELECT id, see FROM months WHERE month = ?").get(month) as { id: number; see: number | null });
  const ship = d.prepare(
    "INSERT INTO shipments (code, mill_id, importer_id, month_id, cn_code, tonnes, status, see) VALUES (?, ?, ?, ?, '7208', ?, 'submitted', ?)",
  );
  const novM = monthId("2026-11"), octM = monthId("2026-10");
  ship.run("KS-2201", millId, importerId, novM.id, 1000, novM.see);
  ship.run("KS-2202", millId, importerId, octM.id, 400, octM.see);
  log("system", "Demo data seeded: Kaveri Steel (IN) -> Rheinstahl Handel (DE)");
}

async function main() {
  if (RESET) {
    // Clear demo rows in place (works while the app is running), keep meter/price settings.
    db().exec("DELETE FROM shipments; DELETE FROM resolutions; DELETE FROM pack_files; DELETE FROM months; DELETE FROM datapacks; DELETE FROM mills; DELETE FROM importers; DELETE FROM webhook_events; DELETE FROM app_log; DELETE FROM connections; DELETE FROM sync_runs;");
    for (const f of fs.readdirSync(UPLOAD_DIR)) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
    console.log(`Reset: demo data and uploads in ${DATA_DIR} cleared. A new importer + subscription will be created in Stripe.`);
  }
  const meterId = getSetting("meter_id") ?? (await ensureMeter());
  setSetting("meter_id", meterId);
  const priceId = getSetting("price_id") ?? (await ensurePrice(meterId));
  setSetting("price_id", priceId);
  console.log("Meter:", meterId, "\nPrice:", priceId);
  const savingsMeterId = getSetting("savings_meter_id") ?? (await ensureMeter(SAVINGS_METER_EVENT_NAME, "CBAM savings (EUR)"));
  setSetting("savings_meter_id", savingsMeterId);
  const savingsPriceId = getSetting("savings_price_id") ?? (await ensureSavingsPrice(savingsMeterId));
  setSetting("savings_price_id", savingsPriceId);
  console.log("Savings meter:", savingsMeterId, "\nSavings price:", savingsPriceId);
  if (!getSetting("onboarding_link_url")) {
    const link = await ensureOnboardingLink();
    setSetting("onboarding_link_id", link.id);
    setSetting("onboarding_link_url", link.url);
  }
  console.log("Onboarding Payment Link:", getSetting("onboarding_link_url"));

  const existingImporter = db().prepare("SELECT * FROM importers ORDER BY id LIMIT 1").get() as { subscription_id: string } | undefined;
  if (!existingImporter) {
    const importer = await createImporterInStripe([priceId, savingsPriceId]);
    console.log("Customer:", importer.customerId, "\nSubscription:", importer.subscriptionId);
    seedDemoData(importer);
  } else {
    if (await ensureSubscriptionHasPrice(existingImporter.subscription_id, savingsPriceId)) console.log("Added the success-fee price to the existing subscription.");
    console.log("Demo data already present (use --reset to start fresh).");
  }
  console.log("Done. Start the app with: npm run dev");
}

main().catch((err) => {
  console.error(err?.raw?.message ?? err);
  process.exit(1);
});
