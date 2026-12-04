// Self-check: the December sample pack read from Excel must equal the same pack read from CSV.
// Cells are typed the way a real export would be: real date cells (shown dd/mm/yyyy) and numbers with thousands separators.
// Usage: npx tsx scripts/check-excel.ts [outDir]   (outDir: also save the .xlsx files there, to try in the app)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { excelToCsv, parseCsv } from "../src/lib/datapack/csv";
import { detectKind, parsePack, type FileKind } from "../src/lib/datapack/parse";

const dir = path.join(process.cwd(), "sample-data", "2026-12");
const outDir = process.argv[2];
const serial = (iso: string) => (Date.parse(iso) - Date.UTC(1899, 11, 30)) / 86_400_000;

function toWorkbook(csv: string, bookType: "xlsx" | "xls"): Buffer {
  const rows = parseCsv(csv);
  const header = Object.keys(rows[0]);
  const ws = XLSX.utils.aoa_to_sheet([header]);
  rows.forEach((row, r) => header.forEach((h, c) => {
    const s = row[h];
    const cell: XLSX.CellObject =
      /^\d{4}-\d{2}-\d{2}$/.test(s) ? { t: "n", v: serial(s), z: "dd/mm/yyyy" }
      : s !== "" && Number.isFinite(Number(s)) ? { t: "n", v: Number(s), z: "#,##0.00" }
      : { t: "s", v: s };
    ws[XLSX.utils.encode_cell({ r: r + 1, c })] = cell;
  }));
  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: header.length - 1 } });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Export");
  return XLSX.write(wb, { type: "buffer", bookType });
}

const csvTexts: Partial<Record<FileKind, string>> = {};
const xlsxTexts: Partial<Record<FileKind, string>> = {};
const xlsTexts: Partial<Record<FileKind, string>> = {};
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".csv"))) {
  const csv = fs.readFileSync(path.join(dir, f), "utf8");
  const kind = detectKind(csv)!;
  const xlsx = toWorkbook(csv, "xlsx");
  csvTexts[kind] = csv;
  xlsxTexts[kind] = excelToCsv(xlsx);
  xlsTexts[kind] = excelToCsv(toWorkbook(csv, "xls"));
  assert.equal(detectKind(xlsxTexts[kind]!), kind, `${f}: kind not recognised from Excel`);
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, f.replace(/\.csv$/, ".xlsx")), xlsx);
  }
}
const expected = parsePack(csvTexts);
assert.deepEqual(parsePack(xlsxTexts), expected, ".xlsx pack differs from CSV pack");
assert.deepEqual(parsePack(xlsTexts), expected, ".xls pack differs from CSV pack");
console.log(`OK: .xlsx and .xls give the same ${expected.month} pack as CSV (${expected.receipts.length} receipts, ${expected.certs.length} certs, ${expected.meter.length} meter days)`);
