import * as XLSX from "xlsx";

export const isExcel = (filename: string) => /\.xlsx?$/i.test(filename);

/** First sheet of an .xlsx/.xls file as CSV text: real date cells become YYYY-MM-DD, numbers stay unformatted. */
export function excelToCsv(content: Buffer): string {
  const wb = XLSX.read(content, { type: "buffer", cellNF: true });
  // shortcut: reads the first sheet only; upgrade if mills send all five exports as tabs of one workbook.
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws?.["!ref"]) return "";
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const rows: (string | number | null)[][] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const row: (string | number | null)[] = [];
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell: XLSX.CellObject | undefined = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cell || cell.v == null) row.push(null);
      else if (cell.t === "n" && cell.z && XLSX.SSF.is_date(cell.z)) row.push(XLSX.SSF.format("yyyy-mm-dd", cell.v));
      else row.push(cell.t === "n" ? (cell.v as number) : String(cell.v));
    }
    rows.push(row);
  }
  const [header = [], ...body] = rows;
  return toCsv(header.map((h) => String(h ?? "")), body);
}

/** Minimal RFC 4180 CSV parser/writer (quoted fields, embedded commas/quotes, CRLF). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const esc = (v: string | number | null) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n") + "\r\n";
}
