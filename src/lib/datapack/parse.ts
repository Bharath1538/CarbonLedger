import { parseCsv } from "./csv";

// The five exports a mill already produces at month end.
export type FileKind = "goods_receipts" | "stock_statement" | "lab_certificates" | "gas_meter_daily" | "production_log";

export const FILE_KINDS: { kind: FileKind; label: string; system: string; required: string[] }[] = [
  { kind: "goods_receipts", label: "Goods receipts", system: "ERP purchasing (goods-receipt postings)", required: ["GR_No", "Posting_Date", "Material_Code", "Quantity", "UoM"] },
  { kind: "stock_statement", label: "Stock statement", system: "Stockyard survey (opening / closing)", required: ["Material_Code", "Opening_Stock_t", "Closing_Stock_t"] },
  { kind: "lab_certificates", label: "Lab certificates", system: "Quality lab / supplier analyses", required: ["Cert_No", "Material_Code", "Lot", "Carbon", "Basis"] },
  { kind: "gas_meter_daily", label: "Gas meter export", system: "Plant historian (daily meter totals)", required: ["Date", "Meter_ID", "Volume_Nm3", "Status"] },
  { kind: "production_log", label: "Production log", system: "Production / dispatch system", required: ["Date", "HRC_t", "Tar_Sold_t"] },
];

export interface Receipt {
  gr_no: string; date: string; material: string; description: string; vendor: string;
  qty: number | null; uom: string; lot: string; ticket: string; remark: string;
}
export interface Stock { material: string; opening_t: number; closing_t: number }
export interface LabCert { cert_no: string; material: string; lot: string; date: string; value: number; basis: "pct" | "kgC_per_Nm3"; lab: string }
export interface MeterRow { date: string; meter_id: string; volume_nm3: number | null; status: string }
export interface ProdRow { date: string; hot_metal_t: number; crude_steel_t: number; hrc_t: number; tar_sold_t: number }

export interface Pack {
  month: string;
  receipts: Receipt[];
  stocks: Stock[];
  certs: LabCert[];
  meter: MeterRow[];
  production: ProdRow[];
}

const num = (s: string | undefined): number | null => {
  if (s == null || s.trim() === "") return null;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

export function detectKind(text: string): FileKind | null {
  const first = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  const cols = first.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
  const match = FILE_KINDS.find((k) => k.required.every((r) => cols.includes(r)));
  return match?.kind ?? null;
}

export class PackError extends Error {}

/** Parse the five CSV exports into a Pack. Throws PackError with a readable message. */
export function parsePack(files: Partial<Record<FileKind, string>>): Pack {
  const missing = FILE_KINDS.filter((k) => !files[k.kind]).map((k) => k.label);
  if (missing.length) throw new PackError(`Missing file(s): ${missing.join(", ")}`);

  const receipts: Receipt[] = parseCsv(files.goods_receipts!).map((r) => ({
    gr_no: r.GR_No, date: r.Posting_Date, material: r.Material_Code, description: r.Material_Desc ?? "",
    vendor: r.Vendor ?? "", qty: num(r.Quantity), uom: (r.UoM ?? "").toUpperCase(), lot: r.Lot ?? "",
    ticket: r.Weighbridge_or_RR ?? "", remark: r.Remark ?? "",
  }));
  const stocks: Stock[] = parseCsv(files.stock_statement!).map((r) => ({
    material: r.Material_Code, opening_t: num(r.Opening_Stock_t) ?? 0, closing_t: num(r.Closing_Stock_t) ?? 0,
  }));
  const certs: LabCert[] = parseCsv(files.lab_certificates!).map((r) => ({
    cert_no: r.Cert_No, material: r.Material_Code, lot: r.Lot || "*", date: r.Sample_Date ?? "",
    value: num(r.Carbon) ?? NaN, basis: r.Basis === "kgC_per_Nm3" ? "kgC_per_Nm3" : "pct", lab: r.Lab ?? "",
  }));
  const meter: MeterRow[] = parseCsv(files.gas_meter_daily!).map((r) => ({
    date: r.Date, meter_id: r.Meter_ID, volume_nm3: num(r.Volume_Nm3), status: r.Status ?? "",
  }));
  const production: ProdRow[] = parseCsv(files.production_log!).map((r) => ({
    date: r.Date, hot_metal_t: num(r.Hot_Metal_t) ?? 0, crude_steel_t: num(r.Crude_Steel_t) ?? 0,
    hrc_t: num(r.HRC_t) ?? 0, tar_sold_t: num(r.Tar_Sold_t) ?? 0,
  }));

  if (!production.length) throw new PackError("Production log has no rows");
  const months = new Set(production.map((p) => p.date.slice(0, 7)));
  if (months.size !== 1) throw new PackError(`Production log spans ${months.size} months; upload one month at a time`);
  const month = [...months][0];
  if (!/^\d{4}-\d{2}$/.test(month)) throw new PackError("Dates must be YYYY-MM-DD");
  return { month, receipts, stocks, certs, meter, production };
}
