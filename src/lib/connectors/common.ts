// Shared output of the ERP connectors: the three month-end exports an ERP can supply.
// Lab certificates and gas-meter readings are not in Odoo, Tally or SAP (lab system / plant historian),
// so the mill still uploads those two as files.
import { MATERIAL, MATERIALS } from "../datapack/materials";
import { toCsv } from "../datapack/csv";
import type { IncomingFile } from "../datapack/store";

export interface ErpReceipt {
  gr_no: string; date: string; material: string; desc: string; vendor: string;
  qty: number | null; uom: string; lot: string; ticket: string; remark: string;
}
export interface ErpProductionDay { date: string; hot_metal_t: number; crude_steel_t: number; hrc_t: number; tar_sold_t: number }
export interface ErpExtract {
  source: string;
  receipts: ErpReceipt[];
  stocks: { material: string; opening_t: number; closing_t: number }[];
  production: ErpProductionDay[];
  /** Lines that are not production materials (stationery, spares...): never imported. */
  skipped: string[];
}

/** Why an ERP call failed. "auth": login refused or settings wrong, the mill must reconnect.
 *  "unreachable": the ERP could not be reached, try again later. "other": anything else. */
export type ErpFailure = "auth" | "unreachable" | "other";
export class ErpError extends Error {
  constructor(message: string, readonly kind: ErpFailure) { super(message); }
}
export const failureOf = (err: unknown): ErpFailure => (err instanceof ErpError ? err.kind : "other");
/** An ERP that does not answer within this time counts as unreachable (real TallyPrime can hang for minutes). */
export const ERP_TIMEOUT_MS = Number(process.env.CL_ERP_TIMEOUT_MS) || 120_000;

/** Materials whose stock the stockyard survey covers (everything bought by the tonne). */
export const STOCKED = MATERIALS.filter((m) => m.role !== "output" && m.unit === "t").map((m) => m.code);
export const isProductionMaterial = (code: string) => code in MATERIAL;

/** ERP unit names -> the units our engine understands. */
const UOM: Record<string, string> = {
  t: "T", mt: "MT", tonne: "T", tonnes: "T", kg: "KG", "m³": "NM3", m3: "NM3", nm3: "NM3", scm: "NM3",
  to: "T", tne: "T", kgm: "KG", mtq: "NM3", // SAP internal (TO) and ISO (TNE, KGM, MTQ) unit codes
};
export const normUom = (u: string) => UOM[u.trim().toLowerCase()] ?? u.trim().toUpperCase();

export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const prevEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { start: `${month}-01`, end, next: `${next}-01`, prevEnd };
}

export function addProduction(days: Map<string, ErpProductionDay>, date: string, field: keyof Omit<ErpProductionDay, "date">, qty: number) {
  const d = days.get(date) ?? { date, hot_metal_t: 0, crude_steel_t: 0, hrc_t: 0, tar_sold_t: 0 };
  d[field] = Math.round((d[field] + qty) * 1000) / 1000;
  days.set(date, d);
}

/** Write the extract as the CSV exports the importer already reads (same columns as a manual upload). */
export function toPackFiles(x: ErpExtract, month: string): IncomingFile[] {
  const tag = x.source.toLowerCase();
  const csv = (name: string, header: string[], rows: (string | number | null)[][]) =>
    ({ filename: `${tag}_${name}_${month}.csv`, content: Buffer.from(toCsv(header, rows), "utf8") });
  return [
    csv("goods_receipts", ["GR_No", "Posting_Date", "Material_Code", "Material_Desc", "Vendor", "Quantity", "UoM", "Lot", "Weighbridge_or_RR", "Remark"],
      x.receipts.map((r) => [r.gr_no, r.date, r.material, r.desc, r.vendor, r.qty, r.uom, r.lot, r.ticket, r.remark])),
    csv("stock_statement", ["Material_Code", "Opening_Stock_t", "Closing_Stock_t"], x.stocks.map((s) => [s.material, s.opening_t, s.closing_t])),
    csv("production_log", ["Date", "Hot_Metal_t", "Crude_Steel_t", "HRC_t", "Tar_Sold_t"],
      [...x.production].sort((a, b) => a.date.localeCompare(b.date)).map((p) => [p.date, p.hot_metal_t, p.crude_steel_t, p.hrc_t, p.tar_sold_t])),
  ];
}
