// Checks the SAP connector against SAP's real API sandbox (api.sap.com, read-only demo company).
//   SAP_SANDBOX_API_KEY=... npx tsx scripts/poc-erp/sap/sandbox-check.ts
// (or put SAP_SANDBOX_API_KEY in .env.local and run with node --env-file=.env.local --import tsx)
// The sandbox holds SAP's generic demo data (pieces, not tonnes), so this checks that the connector reads
// SAP's real response format correctly: dates, units, batches, cancelled postings, receipts vs production
// vs deliveries, and physical inventory recounts/deletions. It does not hold a steel mill's month.
import assert from "node:assert/strict";
import { countedOn, fetchSapMonth, sapDate, type SapConfig } from "../../../src/lib/connectors/sap";

const URL = "https://sandbox.api.sap.com/s4hanacloud/sap/opu/odata/sap";
const key = (process.env.SAP_SANDBOX_API_KEY ?? "").trim();
if (!key) { console.error("Set SAP_SANDBOX_API_KEY (free key from api.sap.com)."); process.exit(1); }
const month = "2016-09"; // the sandbox month with supplier receipts, production receipts, deliveries and cancellations

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw OData rows, checked by the asserts below
type Row = Record<string, any>;
async function raw(path: string, params: Record<string, string>): Promise<Row[]> {
  const q = new URLSearchParams({ ...params, $format: "json" });
  const res = await fetch(`${URL}/${path}?${q}`, { headers: { APIKey: key, Accept: "application/json" } });
  assert.equal(res.status, 200, `${path}: HTTP ${res.status}`);
  return ((await res.json()) as { d: { results: Row[] } }).d.results;
}
const top = (rows: Row[]) => Object.entries(rows.reduce<Record<string, number>>((a, r) => ((a[r.Material] = (a[r.Material] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]).map(([m]) => m);

async function main() {
  // Independent read of the month, straight from SAP.
  const docs = await raw("API_MATERIAL_DOCUMENT_SRV/A_MaterialDocumentHeader", {
    $filter: `PostingDate ge datetime'${month}-01T00:00:00' and PostingDate le datetime'${month}-30T00:00:00'`,
    $expand: "to_MaterialDocumentItem", $top: "5000",
  });
  const items = docs.flatMap((h) => h.to_MaterialDocumentItem.results.map((i: Row) => ({ ...i, date: sapDate(h.PostingDate), ref: h.ReferenceDocument })));
  const live = items.filter((i) => i.Plant === "1710" && !i.GoodsMovementIsCancelled && !i.ReversedMaterialDocument);
  const supp = live.filter((i) => i.GoodsMovementType === "101" && i.Supplier && !i.ManufacturingOrder);
  const prod = live.filter((i) => i.GoodsMovementType === "101" && i.ManufacturingOrder);
  const dlv = live.filter((i) => i.GoodsMovementType === "601");
  const cancelled = items.filter((i) => i.GoodsMovementIsCancelled || i.ReversedMaterialDocument);
  assert.ok(supp.length && prod.length && dlv.length && cancelled.length, "sandbox month has all movement kinds");

  // Map SAP's demo materials onto our codes: one bought material, one product, one delivered material.
  const [bought, other] = top(supp);
  const [made] = top(prod);
  const [shipped] = top(dlv);
  const cfg: SapConfig = { url: URL, auth: { apiKey: key }, plant: "1710", items: { [bought]: "COKCOAL", [made]: "HRC", [shipped]: "TAR" } };
  const x = await fetchSapMonth(cfg, month);

  const want = supp.filter((i) => i.Material === bought);
  assert.equal(x.receipts.length, want.length, "every live supplier receipt of the mapped material, nothing else");
  assert.ok(x.receipts.every((r) => r.date.startsWith(month)), "posting dates read from /Date(...)/");
  assert.ok(x.receipts.every((r) => r.uom && r.vendor && r.gr_no.includes("/")), "unit, supplier, document/item number");
  assert.ok(x.receipts.every((r) => !/^d+$/.test(r.vendor)), "supplier numbers resolved to names");
  const gone = new Set(cancelled.map((i) => `${i.MaterialDocument}/${i.MaterialDocumentItem}`));
  assert.ok(x.receipts.every((r) => !gone.has(r.gr_no)), "cancelled postings and reversals dropped");
  assert.equal(x.receipts.filter((r) => r.qty == null).length, want.filter((i) => !i.ref).length, "no reference document = not weighed");
  const sum = (a: number[]) => Math.round(a.reduce((p, c) => p + c, 0) * 1000) / 1000;
  assert.equal(sum(x.production.map((p) => p.hrc_t)), sum(prod.filter((i) => i.Material === made).map((i) => Number(i.QuantityInEntryUnit))), "production receipts");
  assert.equal(sum(x.production.map((p) => p.tar_sold_t)), sum(dlv.filter((i) => i.Material === shipped).map((i) => Number(i.QuantityInEntryUnit))), "deliveries");
  if (other) assert.ok(x.skipped.some((s) => s.includes(other)), "unmapped materials reported as skipped");

  // Physical inventory: TG11 in plant 1710 was counted on 2017-06-27: one deleted line, one recounted, one valid.
  const counts = await raw("API_PHYSICAL_INVENTORY_DOC_SRV/A_PhysInventoryDocItem", { $filter: "Material eq 'TG11'", $top: "200" });
  const all = counts.filter((c) => c.Plant === "1710" && sapDate(c.PhysicalInventoryLastCountDate) === "2017-06-27");
  const valid = all.filter((c) => c.PhysicalInventoryItemIsCounted && !c.PhysInvtryItemIsDeleted && !c.PhysInvtryItemIsRecounted);
  assert.ok(all.length > valid.length, "sandbox has deleted/recounted count lines on that date");
  const got = countedOn(counts, { plant: "1710", items: { TG11: "COKCOAL" } }, "2017-06-27").get("COKCOAL");
  assert.equal(got, valid.reduce((p, c) => p + Number(c.Quantity), 0), "only valid count lines");

  console.log(`SAP sandbox ${month}: ${x.receipts.length} supplier receipts (${cancelled.length} cancelled/reversal lines dropped), ` +
    `${x.production.length} production days, ${x.skipped.length} unmapped lines skipped; suppliers ${[...new Set(x.receipts.map((r) => r.vendor))].join(", ")}; units ${[...new Set(x.receipts.map((r) => r.uom))].join(",")}; ` +
    `stock count TG11 2017-06-27: ${got} (${all.length - valid.length} deleted/recounted lines ignored)`);
  console.log("SAP connector vs real SAP sandbox: OK");
}
main().catch((e) => { console.error(e); process.exit(1); });
