/**
 * Synthetic month-end data pack for a fictional integrated BF/BOF mill (Kaveri Steel).
 * ALL DATA IS DEMO DATA. Quantities are scaled to ~330 t/day of hot-rolled coil; carbon contents
 * are plausible ranges for each material, not measurements from a real plant.
 *
 * Scenarios inject the data problems real month-end exports have, so the issue engine has
 * something real to catch:
 *   oct: coking-coal stockyard survey missing (cannot compute consumption -> blocks verification)
 *   nov: duplicate goods receipt + 2-day gas-meter outage (resolved by the mill in the seed)
 *   dec: duplicate receipt, kg typed into a tonnes field, unweighed truck, missing lab certificate,
 *        3-day gas-meter outage (left open for the live demo)
 */
import { toCsv } from "./csv";
import type { FileKind } from "./parse";

export type Scenario = "oct" | "nov" | "dec" | "clean";

function rng(seedText: string) {
  let h = 2166136261;
  for (const c of seedText) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// Monthly consumption per 10,000 t of hot-rolled coil (demo calibration).
const PER_10KT = { COKCOAL: 7200, PCICOAL: 1500, COKEPUR: 200, LIMEST: 1400, DOLO: 600, SCRAP: 1500, IRONORE: 15000, NATGAS: 500000 };

interface Row { gr: string; date: string; mat: string; desc: string; vendor: string; qty: number | null; uom: string; lot: string; ticket: string; remark: string }

export function generatePack(month: string, scenario: Scenario): Record<FileKind, string> {
  const rand = rng(`kaveri-${month}-${scenario}`);
  const between = (lo: number, hi: number) => lo + (hi - lo) * rand();
  const [y, m] = month.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  const yymm = `${String(y).slice(2)}${String(m).padStart(2, "0")}`;
  const day = (d: number) => `${month}-${String(d).padStart(2, "0")}`;
  const randDay = () => 1 + Math.floor(rand() * days);

  // ---- production log --------------------------------------------------------------
  const production: (string | number)[][] = [];
  let hrcTotal = 0;
  for (let d = 1; d <= days; d++) {
    const hrc = r2(330 * between(0.94, 1.06));
    const crude = r2(hrc / 0.965);
    const hm = r2(crude * 0.9);
    const tar = d % 5 === 0 ? r2(between(26, 34)) : 0;
    hrcTotal += hrc;
    production.push([day(d), hm, crude, hrc, tar]);
  }
  const scale = hrcTotal / 10000;
  const target = Object.fromEntries(Object.entries(PER_10KT).map(([k, v]) => [k, v * scale])) as Record<keyof typeof PER_10KT, number>;

  // ---- goods receipts (true values first; errors injected afterwards) ---------------
  const rows: Row[] = [];
  let grSeq = 5000400000 + m * 1000;
  let ticketSeq = 40000 + m * 900;
  const received: Record<string, number> = {};
  const add = (mat: string, desc: string, vendor: string, qty: number, uom: string, lot: string, ticket: string, remark = "", date = day(randDay())) => {
    rows.push({ gr: String(grSeq++), date, mat, desc, vendor, qty, uom, lot, ticket, remark });
    received[mat] = (received[mat] ?? 0) + (uom === "KG" ? qty / 1000 : qty);
  };

  // Rail rakes (imported coal arrives at port and moves inland by rake).
  const rakes = (mat: string, desc: string, vendor: string, total: number, perRake: number, lots: string[]) => {
    const n = Math.max(lots.length, Math.round(total / perRake));
    for (let i = 0; i < n; i++) {
      const lot = lots[i % lots.length];
      add(mat, desc, vendor, r2((total / n) * between(0.97, 1.03)), "T", lot, `RR-${yymm}-${100 + rows.length}`);
    }
  };
  rakes("COKCOAL", "COKING COAL HARD IMP", "Demo Coal Exports Pty (AU) [DEMO]", target.COKCOAL * between(0.96, 1.05), 3800, [`V-${yymm}-01 MV DEMO STAR`, `V-${yymm}-02 MV DEMO PEARL`]);
  rakes("PCICOAL", "PCI COAL LOW VOL", "Demo Resources (ID) [DEMO]", target.PCICOAL * between(0.96, 1.05), 760, [`P-${yymm}-01`, `P-${yymm}-02`]);
  rakes("IRONORE", "IRON ORE FINES 63%", "Demo Mines Ltd (Odisha) [DEMO]", target.IRONORE * between(0.96, 1.05), 3900, [`O-${yymm}-01`]);

  // Truck deliveries over the weighbridge.
  const trucks = (mat: string, desc: string, vendors: { name: string; uom: "T" | "KG" }[], total: number, load: number) => {
    let sum = 0;
    while (sum < total) {
      const q = r2(load * between(0.92, 1.08));
      const v = vendors[Math.floor(rand() * vendors.length)];
      add(mat, desc, v.name, v.uom === "KG" ? Math.round(q * 1000) : q, v.uom, `${mat}-${yymm}`, `WB-${ticketSeq++}`);
      sum += q;
    }
  };
  trucks("COKEPUR", "MET COKE 25-80MM", [{ name: "Demo Coke Works [DEMO]", uom: "T" }], target.COKEPUR * between(0.95, 1.05), 28);
  trucks("LIMEST", "LIMESTONE BF GRADE", [{ name: "Demo Minerals A [DEMO]", uom: "T" }, { name: "Demo Minerals B [DEMO]", uom: "KG" }], target.LIMEST * between(0.95, 1.06), 25);
  trucks("DOLO", "DOLOMITE SMS GRADE", [{ name: "Demo Minerals A [DEMO]", uom: "T" }], target.DOLO * between(0.95, 1.06), 25);
  trucks("SCRAP", "HMS 1&2 SCRAP", [{ name: "Demo Recyclers [DEMO]", uom: "T" }], target.SCRAP * between(0.95, 1.06), 18);

  // ---- gas meter (true daily volumes) + supplier invoice ------------------------------
  const meter: (string | number | null)[][] = [];
  let gasTrue = 0;
  for (let d = 1; d <= days; d++) {
    const v = Math.round((target.NATGAS / days) * between(0.96, 1.04));
    gasTrue += v;
    meter.push([day(d), "NG-MAIN-01", v, "OK"]);
  }
  add("NATGAS", "NATURAL GAS (PIPELINE)", "Demo Gas Transmission [DEMO]", Math.round(gasTrue * between(0.997, 1.003)), "NM3", `INV-NG-${yymm}`, "-", "Monthly supplier invoice", day(days));

  // ---- stock statement (consumption = receipts + opening - closing) -------------------
  const stockRows: (string | number)[][] = [];
  for (const mat of ["COKCOAL", "PCICOAL", "COKEPUR", "LIMEST", "DOLO", "SCRAP", "IRONORE"] as const) {
    const consumption = target[mat];
    let opening = consumption * between(0.25, 0.45);
    let closing = opening + (received[mat] ?? 0) - consumption;
    if (closing < consumption * 0.1) { opening += consumption * 0.3 - closing; closing = consumption * 0.3; }
    if (scenario === "oct" && mat === "COKCOAL") continue; // stockyard survey not done
    stockRows.push([mat, r2(opening), r2(closing)]);
  }

  // ---- lab certificates -------------------------------------------------------------------
  const certs: (string | number)[][] = [];
  let certSeq = 1;
  const cert = (mat: string, lot: string, value: number, basis: string, lab: string, d = randDay()) =>
    certs.push([`LAB/${yymm}/${String(certSeq++).padStart(3, "0")}`, mat, lot, day(d), value, basis, lab]);
  const QC = "Kaveri Steel QC Lab [DEMO]";
  for (const lot of [...new Set(rows.filter((r) => r.mat === "COKCOAL").map((r) => r.lot))]) cert("COKCOAL", lot, r2(between(77.5, 79.5)), "pct", QC);
  for (const lot of [...new Set(rows.filter((r) => r.mat === "PCICOAL").map((r) => r.lot))]) {
    if (scenario === "dec" && lot.endsWith("-02")) continue; // sample never sent to the lab
    cert("PCICOAL", lot, r2(between(71, 73.5)), "pct", QC);
  }
  cert("COKEPUR", "*", r2(between(85.5, 87.5)), "pct", QC);
  cert("LIMEST", "*", r2(between(11.3, 11.7)), "pct", QC);
  cert("DOLO", "*", r2(between(12.4, 12.8)), "pct", QC);
  cert("SCRAP", "*", r3(between(0.15, 0.25)), "pct", QC);
  cert("NATGAS", "*", r3(between(0.528, 0.538)), "kgC_per_Nm3", "Supplier gas analysis [DEMO]");
  cert("HRC", "*", r3(between(0.11, 0.15)), "pct", QC);
  cert("TAR", "*", r2(between(88, 90)), "pct", QC);

  // ---- inject real-world data problems ---------------------------------------------------
  const pick = (mat: string) => rows.filter((r) => r.mat === mat && r.ticket.startsWith("WB-"));
  if (scenario === "nov" || scenario === "dec") {
    const src = pick("LIMEST")[3];
    rows.push({ ...src, gr: String(grSeq++), remark: "Re-posted after ERP timeout" }); // same weighbridge ticket twice
    for (let d = scenario === "dec" ? 12 : 20; d <= (scenario === "dec" ? 14 : 21); d++) {
      meter[d - 1][2] = null;
      meter[d - 1][3] = "COMM FAIL";
    }
  }
  if (scenario === "dec") {
    const s = pick("SCRAP")[5];
    s.qty = Math.round((s.qty ?? 0) * 1000); // typed in kg, UoM still T
    const dolo = pick("DOLO")[2];
    dolo.qty = null;
    dolo.remark = "Weighbridge WB-2 down; not weighed";
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.gr.localeCompare(b.gr));
  return {
    goods_receipts: toCsv(
      ["GR_No", "Posting_Date", "Material_Code", "Material_Desc", "Vendor", "Quantity", "UoM", "Lot", "Weighbridge_or_RR", "Remark"],
      rows.map((r) => [r.gr, r.date, r.mat, r.desc, r.vendor, r.qty, r.uom, r.lot, r.ticket, r.remark]),
    ),
    stock_statement: toCsv(["Material_Code", "Opening_Stock_t", "Closing_Stock_t"], stockRows),
    lab_certificates: toCsv(["Cert_No", "Material_Code", "Lot", "Sample_Date", "Carbon", "Basis", "Lab"], certs),
    gas_meter_daily: toCsv(["Date", "Meter_ID", "Volume_Nm3", "Status"], meter),
    production_log: toCsv(["Date", "Hot_Metal_t", "Crude_Steel_t", "HRC_t", "Tar_Sold_t"], production),
  };
}
