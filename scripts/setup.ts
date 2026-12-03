/**
 * One-time setup: creates the Stripe sandbox objects and seeds the local database.
 *
 *   npm run setup           # create anything missing, keep existing data
 *   npm run setup -- --reset  # wipe local DB + uploads and start the demo fresh
 *
 * Stripe objects created (sandbox only):
 *   Billing Meter "tonnes_verified" (sum) -> metered, graduated tiered EUR price
 *   Customer (German importer, address outside India) -> subscription (send_invoice, net 30)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db, DATA_DIR, UPLOAD_DIR, getSetting, setSetting, log } from "../src/lib/db";
import { stripe, METER_EVENT_NAME } from "../src/lib/stripe";
import { PRICING, seePerTonne } from "../src/lib/cbam";

const RESET = process.argv.includes("--reset");
const PRICE_LOOKUP_KEY = "cbam_verified_tonnes_eur_v1";

async function ensureMeter(): Promise<string> {
  const s = stripe();
  const existing = await s.billing.meters.list({ status: "active", limit: 100 });
  const found = existing.data.find((m) => m.event_name === METER_EVENT_NAME);
  if (found) return found.id;
  const meter = await s.billing.meters.create({
    display_name: "Verified tonnes",
    event_name: METER_EVENT_NAME,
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

async function createImporterInStripe(priceId: string) {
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
    items: [{ price: priceId }],
    collection_method: "send_invoice",
    days_until_due: 30,
    description: "CBAM emissions data service (export of services)",
    metadata: { app: "carbonledger" },
  });
  return { customerId: customer.id, subscriptionId: sub.id };
}

function writeEvidence(activityId: number, kind: string, filename: string, body: string) {
  const content = `DEMO DOCUMENT - NOT A REAL INVOICE\n${body}\n`;
  const sha256 = crypto.createHash("sha256").update(content).digest("hex");
  const storedAs = `${sha256.slice(0, 16)}-${filename}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, storedAs), content);
  db()
    .prepare("INSERT INTO evidence (activity_id, kind, filename, stored_as, sha256, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(activityId, kind, filename, storedAs, sha256, new Date().toISOString());
}

function seedDemoData(importer: { customerId: string; subscriptionId: string }) {
  const d = db();
  const now = new Date().toISOString();
  const importerId = Number(
    d.prepare("INSERT INTO importers (name, city, country, stripe_customer_id, subscription_id) VALUES (?, ?, ?, ?, ?)")
      .run("Rheinstahl Handel GmbH", "Hamburg", "DE", importer.customerId, importer.subscriptionId).lastInsertRowid,
  );
  const millId = Number(
    d.prepare("INSERT INTO mills (name, city, country, cn_code, route) VALUES (?, ?, ?, ?, ?)")
      .run("Kaveri Steel Ltd", "Jamshedpur", "IN", "7208", "C (BF/BOF)").lastInsertRowid,
  );

  // November: complete evidence. 19,500 tCO2 / 10,000 t = 1.95 t/t.
  const nov = { coking_coal: 6500, natural_gas: 500, limestone: 1850, production_t: 10000 };
  const novId = Number(
    d.prepare("INSERT INTO activity (mill_id, month, coking_coal, natural_gas, limestone, production_t, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(millId, "2026-11", nov.coking_coal, nov.natural_gas, nov.limestone, nov.production_t, now).lastInsertRowid,
  );
  writeEvidence(novId, "coal_invoice", "coal-invoice-2026-11.pdf", "Supplier: Demo Coal Co. Coking coal 6,500 t. Nov 2026.");
  writeEvidence(novId, "gas_invoice", "gas-invoice-2026-11.pdf", "Supplier: Demo Gas Ltd. Natural gas 500 t. Nov 2026.");
  writeEvidence(novId, "limestone_invoice", "limestone-invoice-2026-11.pdf", "Supplier: Demo Minerals. Limestone 1,850 t. Nov 2026.");
  writeEvidence(novId, "production_log", "production-log-2026-11.xlsx", "Hot-rolled coil (CN 7208) produced: 10,000 t. Nov 2026.");

  // October: gas invoice missing, so the verifier cannot sign it off.
  const oct = { coking_coal: 5900, natural_gas: 480, limestone: 1700, production_t: 9000 };
  const octId = Number(
    d.prepare("INSERT INTO activity (mill_id, month, coking_coal, natural_gas, limestone, production_t, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(millId, "2026-10", oct.coking_coal, oct.natural_gas, oct.limestone, oct.production_t, now).lastInsertRowid,
  );
  writeEvidence(octId, "coal_invoice", "coal-invoice-2026-10.pdf", "Supplier: Demo Coal Co. Coking coal 5,900 t. Oct 2026.");
  writeEvidence(octId, "limestone_invoice", "limestone-invoice-2026-10.pdf", "Supplier: Demo Minerals. Limestone 1,700 t. Oct 2026.");
  writeEvidence(octId, "production_log", "production-log-2026-10.xlsx", "Hot-rolled coil (CN 7208) produced: 9,000 t. Oct 2026.");

  const ship = d.prepare(
    "INSERT INTO shipments (code, mill_id, importer_id, activity_id, cn_code, tonnes, status, see) VALUES (?, ?, ?, ?, '7208', ?, 'submitted', ?)",
  );
  ship.run("KS-2201", millId, importerId, novId, 1000, seePerTonne(nov));
  ship.run("KS-2202", millId, importerId, octId, 400, seePerTonne(oct));
  log("system", "Demo data seeded: Kaveri Steel (IN) -> Rheinstahl Handel (DE)");
}

async function main() {
  if (RESET) {
    // Clear demo rows in place (works while the app is running), keep meter/price settings.
    db().exec("DELETE FROM shipments; DELETE FROM evidence; DELETE FROM activity; DELETE FROM mills; DELETE FROM importers; DELETE FROM webhook_events; DELETE FROM app_log;");
    for (const f of fs.readdirSync(UPLOAD_DIR)) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
    console.log(`Reset: demo data and uploads in ${DATA_DIR} cleared. A new importer + subscription will be created in Stripe.`);
  }
  const meterId = getSetting("meter_id") ?? (await ensureMeter());
  setSetting("meter_id", meterId);
  const priceId = getSetting("price_id") ?? (await ensurePrice(meterId));
  setSetting("price_id", priceId);
  console.log("Meter:", meterId, "\nPrice:", priceId);

  const hasImporter = db().prepare("SELECT COUNT(*) n FROM importers").get() as { n: number };
  if (!hasImporter.n) {
    const importer = await createImporterInStripe(priceId);
    console.log("Customer:", importer.customerId, "\nSubscription:", importer.subscriptionId);
    seedDemoData(importer);
  } else {
    console.log("Demo data already present (use --reset to start fresh).");
  }
  console.log("Done. Start the app with: npm run dev");
}

main().catch((err) => {
  console.error(err?.raw?.message ?? err);
  process.exit(1);
});
