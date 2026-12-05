// Self-check for the ERP connectors (no app, no Stripe): npx tsx scripts/poc-erp/check.ts
// Both connectors must rebuild exactly the month the mill really had (same receipts, stock,
// production, so the same data issues), and must leave out non-production items.
import assert from "node:assert/strict";
import { parsePack, type FileKind } from "../../src/lib/datapack/parse";
import { detectIssues } from "../../src/lib/datapack/engine";
import { toPackFiles, type ErpExtract } from "../../src/lib/connectors/common";
import { fetchOdooMonth } from "../../src/lib/connectors/odoo";
import { fetchTallyMonth, qtyUnit } from "../../src/lib/connectors/tally";
import { fetchSapMonth } from "../../src/lib/connectors/sap";
import { ODOO_KEY, SAP_ITEMS, SAP_PASSWORD, SAP_PLANT, SAP_USER, seed, startMockOdoo, startMockSap, startMockTally, TALLY_COMPANY, TALLY_ITEMS } from "./mocks";

const month = "2027-01";
const truth = parsePack(seed(month).files);

function asPack(x: ErpExtract) {
  const files = Object.fromEntries(toPackFiles(x, month).map((f) => [f.filename.replace(/^[a-z]+_|_\d{4}-\d{2}\.csv$/g, ""), f.content.toString("utf8")]));
  const plant = seed(month).files; // lab certificates + gas meter come from plant systems, not the ERP
  return parsePack({ ...files, lab_certificates: plant.lab_certificates, gas_meter_daily: plant.gas_meter_daily } as Record<FileKind, string>);
}
const receiptKey = (r: { date: string; material: string; vendor: string; qty: number | null; uom: string; lot: string; ticket: string; remark: string }) =>
  // MT and T are both tonnes; an unweighed truck has no ticket in SAP (it can't post 0 t), so its ticket isn't compared.
  JSON.stringify([r.date, r.material, r.vendor, r.qty, r.uom === "MT" ? "T" : r.uom, r.lot, r.qty == null ? "" : r.ticket, r.remark]);
const codes = (p: ReturnType<typeof parsePack>) => detectIssues(p).map((i) => i.code).sort();

async function main() {
  const odoo = await startMockOdoo(month);
  const tally = await startMockTally(month);
  const sap = await startMockSap(month);
  const sapCfg = { url: `${sap.url}/sap/opu/odata/sap`, auth: { user: SAP_USER, password: SAP_PASSWORD }, plant: SAP_PLANT, items: SAP_ITEMS };
  try {
    const extracts = [
      await fetchOdooMonth({ url: odoo.url, apiKey: ODOO_KEY }, month),
      await fetchTallyMonth({ url: tally.url, company: TALLY_COMPANY, items: TALLY_ITEMS }, month),
      await fetchSapMonth(sapCfg, month),
    ];
    for (const x of extracts) {
      const p = asPack(x);
      assert.equal(p.month, month, `${x.source}: month`);
      assert.deepEqual(p.receipts.map(receiptKey).sort(), truth.receipts.map(receiptKey).sort(), `${x.source}: receipts`);
      assert.deepEqual(p.stocks, truth.stocks, `${x.source}: stock`);
      assert.deepEqual(p.production, truth.production, `${x.source}: production`);
      assert.deepEqual(codes(p), codes(truth), `${x.source}: same data issues`);
      assert.ok(x.skipped.length >= 1, `${x.source}: non-production lines skipped`);
      assert.equal(new Set(x.receipts.map((r) => r.gr_no)).size, x.receipts.length, `${x.source}: receipt numbers unique`);
      assert.ok(x.receipts.every((r) => r.gr_no && !r.gr_no.includes("undefined")), `${x.source}: receipt numbers complete`);
      console.log(`${x.source}: ${p.receipts.length} receipts, ${p.stocks.length} stock rows, ${p.production.length} production days, ` +
        `${codes(p).length} issues (${[...new Set(codes(p))].join(", ")}), skipped: ${x.skipped.join("; ")}`);
    }
    await assert.rejects(fetchOdooMonth({ url: odoo.url, apiKey: "wrong" }, month), /refused the API key/);
    await assert.rejects(fetchTallyMonth({ url: tally.url, company: "Other Co", items: TALLY_ITEMS }, month), /not open in TallyPrime/);
    await assert.rejects(fetchSapMonth({ ...sapCfg, auth: { user: SAP_USER, password: "wrong" } }, month), /refused the login/);
    // Real TallyPrime writes items with a second unit as "base = alternate".
    assert.deepEqual(qtyUnit(" 25.620 MT =  25620 Kg"), { qty: 25.62, uom: "MT" });
    console.log("ERP connectors: OK");
  } finally {
    await odoo.close();
    await tally.close();
    await sap.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
