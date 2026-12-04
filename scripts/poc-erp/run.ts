// ERP connector POC, end to end against the running app (npm run demo, Stripe sandbox):
//   npx tsx scripts/poc-erp/run.ts odoo [2027-01]
//   npx tsx scripts/poc-erp/run.ts tally [2027-02]
// 1. Start a simulated Odoo / Tally loaded with one demo month (as each ERP stores it).
// 2. Connector pulls only production materials -> goods receipts, stock statement, production log.
// 3. Lab certificates + gas meter come from plant systems (not in the ERP): added as files.
//   npx tsx scripts/poc-erp/run.ts odoo-live         (real Odoo in Docker: see scripts/poc-erp/odoo/docker-compose.yml)
// 4. Upload to the app -> issue engine flags what a verifier would reject.
// 5. Mill decisions (simulated here: first allowed action) -> month ready.
// 6. Shipment submitted -> verifier approves -> Stripe meter event -> invoice preview.
//   PAUSE=6 npx tsx scripts/poc-erp/run.ts odoo 2027-03   (slow, to watch it in the browser)
// The verifier step is never automated in the product: it is the trust rule. It is scripted here only for the demo.
import fs from "node:fs";
import path from "node:path";
import { toPackFiles, type ErpExtract } from "../../src/lib/connectors/common";
import { fetchOdooMonth } from "../../src/lib/connectors/odoo";
import { fetchTallyMonth } from "../../src/lib/connectors/tally";
import type { Issue } from "../../src/lib/datapack/engine";
import { ODOO_KEY, seed, startMockOdoo, startMockTally, TALLY_COMPANY, TALLY_ITEMS } from "./mocks";

const source = process.argv[2];
if (source !== "odoo" && source !== "tally" && source !== "odoo-live") {
  console.error("Usage: npx tsx scripts/poc-erp/run.ts odoo|tally|odoo-live [YYYY-MM]");
  process.exit(1);
}
// odoo-live: the real Odoo from scripts/poc-erp/odoo (docker compose), loaded by seed.py with the month in data/odoo-seed.
const SEED_DIR = path.join(process.cwd(), "data", "odoo-seed");
const live = source === "odoo-live";
const month = process.argv[3] ?? (live ? fs.readFileSync(path.join(SEED_DIR, "month.txt"), "utf8").trim() : source === "odoo" ? "2027-01" : "2027-02");
const APP = process.env.APP_URL ?? "http://localhost:3000";
const TONNES = 1000;
const code = `KS-${month.slice(2, 4)}${month.slice(5)}-${source.replace("-live", "").toUpperCase()}`;

// PAUSE=seconds slows the run down so each step can be watched in the browser (e.g. PAUSE=8).
const PAUSE_MS = Number(process.env.PAUSE ?? 0) * 1000;
const pause = () => new Promise((r) => setTimeout(r, PAUSE_MS));
const step = async (n: number, text: string) => { await pause(); console.log(`\n${n}. ${text}`); };
const eur = (cents: number) => `€${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;

async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(APP + path, init).catch(() => { throw new Error(`Cannot reach the app at ${APP}. Start it with: npm run demo`); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${path}: ${data.error ?? res.status}`);
  return data as T;
}
const post = <T = Record<string, unknown>>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

async function main() {
  let x: ErpExtract;
  if (live) {
    const url = process.env.ODOO_URL ?? "http://localhost:8069";
    await step(1, `Real Odoo 19 at ${url} (database carbonledger), ${month} of demo mill data`);
    await step(2, "Connector pulls production materials only (read-only API key of user 'carbonledger')");
    x = await fetchOdooMonth({ url, apiKey: fs.readFileSync(path.join(SEED_DIR, "api_key.txt"), "utf8").trim(), database: "carbonledger" }, month);
  } else {
    await step(1, `Simulated ${source === "odoo" ? "Odoo (JSON-2 API)" : "TallyPrime (XML over HTTP, port 9000)"} with ${month} of demo mill data`);
    const erp = await (source === "odoo" ? startMockOdoo(month) : startMockTally(month));
    try {
      await step(2, "Connector pulls production materials only (read-only)");
      x = source === "odoo"
        ? await fetchOdooMonth({ url: erp.url, apiKey: ODOO_KEY }, month)
        : await fetchTallyMonth({ url: erp.url, company: TALLY_COMPANY, items: TALLY_ITEMS }, month);
    } finally {
      await erp.close();
    }
  }
  console.log(`   ${x.receipts.length} goods receipts, ${x.stocks.length} stockyard stock rows, ${x.production.length} production days`);
  console.log(`   Left out (not production materials): ${x.skipped.join("; ") || "none"}`);

  await step(3, "Lab certificates and gas-meter readings come from the plant's lab system and historian (not the ERP)");
  const plant = seed(month).files;
  const files = [
    ...toPackFiles(x, month),
    { filename: `lab_certificates_${month}.csv`, content: Buffer.from(plant.lab_certificates) },
    { filename: `gas_meter_daily_${month}.csv`, content: Buffer.from(plant.gas_meter_daily) },
  ];
  console.log(`   Files sent: ${files.map((f) => f.filename).join(", ")}`);

  await step(4, "Upload to CarbonLedger; the issue engine checks the month");
  const fd = new FormData();
  for (const f of files) fd.append("files", new Blob([new Uint8Array(f.content)], { type: "text/csv" }), f.filename);
  const imported = await api<{ month: string; openIssues: number }>("/api/datapacks", { method: "POST", body: fd });
  console.log(`   ${imported.month} imported: ${imported.openIssues} issue(s) a verifier would reject`);

  await step(5, "Mill decisions (simulated: the first allowed action for each issue, recorded with a note)");
  const { result } = await api<{ result: { issues: Issue[] } }>(`/api/datapacks/${month}`);
  for (const i of result.issues.filter((i) => i.severity === "blocking" && !i.resolution)) {
    const a = i.actions[0];
    if (!a) throw new Error(`"${i.title}" needs data, not a decision; it can't be resolved automatically`);
    const r = await post<{ ready: boolean; openIssues: number }>(`/api/datapacks/${month}/resolve`, { key: i.key, action: a.id, note: "Simulated mill decision (ERP connector POC)" });
    console.log(`   ${i.title}\n     -> ${a.label} (${r.openIssues} left)`);
    await pause();
  }
  const { result: after } = await api<{ result: { ready: boolean; see: number | null; hrc_t: number } }>(`/api/datapacks/${month}`);
  if (!after.ready) throw new Error(`${month} is still not ready`);
  console.log(`   Month ready: ${after.see?.toFixed(3)} t CO2e per tonne of coil (${Math.round(after.hrc_t).toLocaleString("en-GB")} t produced)`);

  await step(6, `Mill submits shipment ${code}: ${TONNES} t of ${month} coil`);
  await post("/api/shipments", { code, month, tonnes: TONNES });
  const state = await api<{ shipments: { id: number; code: string }[] }>("/api/state");
  const shipment = state.shipments.find((s) => s.code === code)!;

  await step(7, "Verifier approves (scripted for the demo; a person does this in the product)");
  const v = await post<{ identifier: string }>(`/api/shipments/${shipment.id}/verify`);
  console.log(`   Stripe meter event sent: ${TONNES} verified tonnes (identifier ${v.identifier})`);

  await step(8, "What Stripe will bill the EU importer");
  const inv = await api<{ lines: { description: string; amount: number }[]; credits: number; amount_due: number; credit_available: number }>("/api/invoice/preview");
  for (const l of inv.lines) console.log(`   ${l.description}: ${eur(l.amount)}`);
  console.log(`   Credit applied: ${eur(inv.credits)} · Amount due: ${eur(inv.amount_due)} · Credit left: ${eur(inv.credit_available)}`);
  console.log(`\nDone. Open ${APP}/importer to see it; "Close billing period now" finalises the invoice and invoice.paid unlocks the CBAM report.`);
}

main().catch((err) => {
  console.error(`\nStopped: ${(err as Error).message}`);
  if (/already/.test((err as Error).message)) console.error("Run with another month (e.g. 2027-03), or reset the demo: npm run setup -- --reset");
  process.exit(1);
});
