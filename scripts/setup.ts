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
 *   Billing Meter "tonnes_verified" (sum) -> metered, graduated tiered EUR price
 *   Customer (German importer, address outside India) -> subscription (send_invoice, net 30)
 */
import fs from "node:fs";
import path from "node:path";
import { db, DATA_DIR, UPLOAD_DIR, getSetting, setSetting, log } from "../src/lib/db";
import { stripe, METER_EVENT_NAME } from "../src/lib/stripe";
import { PRICING } from "../src/lib/cbam";
import { generatePack, type Scenario } from "../src/lib/datapack/generate";
import { importPack, resolveIssue } from "../src/lib/datapack/store";
import { createImporterInStripe } from "../src/lib/importerBilling";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";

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

type StripeIds = { customerId: string; subscriptionId: string };

function seedDemoData(importer: StripeIds, importer2: StripeIds) {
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

  const monthId = (month: string, mill = millId) =>
    (d.prepare("SELECT id, see FROM months WHERE mill_id = ? AND month = ?").get(mill, month) as { id: number; see: number | null });
  const ship = d.prepare(
    "INSERT INTO shipments (code, mill_id, importer_id, month_id, cn_code, tonnes, status, see) VALUES (?, ?, ?, ?, '7208', ?, 'submitted', ?)",
  );
  const novM = monthId("2026-11"), octM = monthId("2026-10");
  ship.run("KS-2201", millId, importerId, novM.id, 1000, novM.see);
  ship.run("KS-2202", millId, importerId, octM.id, 400, octM.see);

  // A second mill and importer, so each account visibly sees only its own data.
  const importer2Id = Number(
    d.prepare("INSERT INTO importers (name, city, country, stripe_customer_id, subscription_id) VALUES (?, ?, ?, ?, ?)")
      .run("Lombardia Acciai S.p.A.", "Milan", "IT", importer2.customerId, importer2.subscriptionId).lastInsertRowid,
  );
  const mill2Id = Number(
    d.prepare("INSERT INTO mills (name, city, country, cn_code, route) VALUES (?, ?, ?, ?, ?)")
      .run("Anatolia Celik A.S.", "Iskenderun", "TR", "7208", "C (BF/BOF)").lastInsertRowid,
  );
  const nov2 = importGenerated(mill2Id, "2026-11", "nov");
  for (const issue of nov2.result.issues.filter((i) => i.actions.length)) {
    resolveIssue(nov2.packId, issue.key, issue.actions[0].id, "mill", SEED_NOTES[issue.code] ?? "");
  }
  const nov2M = monthId("2026-11", mill2Id);
  ship.run("AC-2201", mill2Id, importer2Id, nov2M.id, 600, nov2M.see);
  log("system", "Demo data seeded: Kaveri Steel (IN) -> Rheinstahl Handel (DE); Anatolia Celik (TR) -> Lombardia Acciai (IT)");
  return { millId, mill2Id, importerId, importer2Id };
}

/** Demo log-ins: one per role, plus a second mill, importer and verifier. Random passwords,
 *  printed once and written to data/demo-accounts.txt (git-ignored). */
function seedDemoUsers(ids: ReturnType<typeof seedDemoData>) {
  const d = db();
  const add = d.prepare("INSERT INTO users (email, password_hash, name, role, mill_id, importer_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const lines: string[] = [];
  const user = (email: string, name: string, role: string, millId: number | null, importerId: number | null) => {
    const password = crypto.randomBytes(9).toString("base64url");
    const id = Number(add.run(email, bcrypt.hashSync(password, 12), name, role, millId, importerId, new Date().toISOString()).lastInsertRowid);
    lines.push(`${role.padEnd(9)} ${email.padEnd(30)} ${password}   (${name})`);
    return id;
  };
  user("mill@kaveri.demo", "Priya Nair", "mill", ids.millId, null);
  user("mill@anatolia.demo", "Emre Yilmaz", "mill", ids.mill2Id, null);
  user("importer@rheinstahl.demo", "Jonas Weber", "importer", null, ids.importerId);
  user("importer@lombardia.demo", "Giulia Rossi", "importer", null, ids.importer2Id);
  const v1 = user("verifier@tuv.demo", "Anna Schmidt", "verifier", null, null);
  const v2 = user("verifier@bureau.demo", "Marc Dubois", "verifier", null, null);
  user("admin@carbonledger.demo", "CarbonLedger admin", "admin", null, null);
  d.prepare("INSERT INTO verifier_mills (user_id, mill_id) VALUES (?, ?)").run(v1, ids.millId);
  d.prepare("INSERT INTO verifier_mills (user_id, mill_id) VALUES (?, ?)").run(v2, ids.mill2Id);
  const file = path.join(DATA_DIR, "demo-accounts.txt");
  const text = ["CarbonLedger demo log-ins (sandbox only; recreated by npm run setup -- --reset)", "", ...lines, ""].join("\n");
  fs.writeFileSync(file, text);
  console.log(`\n${text}\n(saved to ${file})`);
}

async function main() {
  if (RESET) {
    // Clear demo rows in place (works while the app is running), keep meter/price settings.
    db().exec("DELETE FROM shipments; DELETE FROM resolutions; DELETE FROM pack_files; DELETE FROM months; DELETE FROM datapacks; DELETE FROM mills; DELETE FROM importers; DELETE FROM webhook_events; DELETE FROM app_log; DELETE FROM connections; DELETE FROM sync_runs; DELETE FROM users; DELETE FROM sessions; DELETE FROM verifier_mills;");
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
    const importer = await createImporterInStripe({ name: "Rheinstahl Handel GmbH (demo)", email: "accounts@rheinstahl-handel.example",
      line1: "Am Sandtorkai 1", city: "Hamburg", postalCode: "20457", country: "DE" }, priceId);
    const importer2 = await createImporterInStripe({ name: "Lombardia Acciai S.p.A. (demo)", email: "accounts@lombardia-acciai.example",
      line1: "Via Ripamonti 1", city: "Milan", postalCode: "20141", country: "IT" }, priceId);
    console.log("Customers:", importer.customerId, importer2.customerId);
    seedDemoUsers(seedDemoData(importer, importer2));
  } else {
    console.log("Demo data already present (use --reset to start fresh).");
  }
  console.log("Done. Start the app with: npm run dev");
}

main().catch((err) => {
  console.error(err?.raw?.message ?? err);
  process.exit(1);
});
