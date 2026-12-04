// Self-check for PDF lab certificates (no Groq call): the December certificates entered through the
// "confirmed from PDF" path must give the same month as the CSV export, and bad rows must be rejected.
// Runs against a throwaway database in a temp folder. Usage: npx tsx scripts/check-pdf-certs.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = path.join(process.cwd(), "sample-data", "2026-12");
const pdfDir = path.join(process.cwd(), "sample-data", "2026-12-pdf");
process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), "cl-check-"))); // db.ts puts the database under cwd

async function main() {
  const { parseCsv } = await import("../src/lib/datapack/csv");
  const { parsePack, detectKind, PackError } = await import("../src/lib/datapack/parse");
  const { ConfirmedCerts, asReceived } = await import("../src/lib/datapack/pdfcert");
  const { importPack, computeForPack } = await import("../src/lib/datapack/store");

  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".csv")).map((f) => ({ filename: f, content: fs.readFileSync(path.join(dir, f)) }));
  const labFile = files.find((f) => detectKind(f.content.toString("utf8")) === "lab_certificates")!;
  const others = files.filter((f) => f !== labFile);
  const pdfs = fs.readdirSync(pdfDir).map((f) => ({ filename: f, content: fs.readFileSync(path.join(pdfDir, f)) }));

  // What the mill confirms on screen: the certificate values, each tied to its PDF.
  const rows = parseCsv(labFile.content.toString("utf8")).map((r) => ({
    Cert_No: r.Cert_No, Material_Code: r.Material_Code, Lot: r.Lot, Sample_Date: r.Sample_Date, Carbon: r.Carbon, Basis: r.Basis, Lab: r.Lab,
    Source_PDF: pdfs.find((p) => p.filename.includes(r.Cert_No.replace(/\W/g, "_")))!.filename, Extraction_Note: "",
  }));
  const confirmed = ConfirmedCerts.parse(rows);

  const { packId } = importPack(1, others, "mill", { rows: confirmed, pdfs });
  const expected = parsePack(Object.fromEntries(files.map((f) => [detectKind(f.content.toString("utf8"))!, f.content.toString("utf8")])));
  assert.deepEqual(computeForPack(packId).pack, expected, "PDF-confirmed pack differs from CSV pack");

  // Rejections at the trust boundary.
  const bad = (patch: object) => !ConfirmedCerts.safeParse([{ ...confirmed[0], ...patch }]).success;
  assert.ok(bad({ Carbon: "abc" }), "non-numeric carbon accepted");
  assert.ok(bad({ Carbon: "150" }), "carbon over 100 accepted");
  assert.ok(bad({ Cert_No: " " }), "blank certificate number accepted");
  assert.ok(bad({ Sample_Date: "21.12.2026" }), "non-ISO date accepted");
  assert.ok(bad({ Material_Code: "NATGAS", Basis: "pct" }), "natural gas in % accepted");
  assert.ok(!ConfirmedCerts.safeParse([]).success, "empty list accepted");
  assert.throws(() => importPack(1, files, "mill", { rows: confirmed, pdfs }), PackError, "CSV + PDF lab certificates both accepted");

  // Dry-basis carbon is converted in code (the LLM only copies printed numbers).
  const pci = { carbon: 76.84, carbon_reported_basis: "dry", total_moisture_pct: 5, basis: "pct" } as const;
  assert.equal(asReceived(pci).carbon, 72.998, "dry -> as-received conversion");
  assert.equal(asReceived({ ...pci, total_moisture_pct: null }).carbon, null, "dry basis without moisture must not guess");
  assert.equal(asReceived({ ...pci, carbon_reported_basis: "as_received" }).carbon, 76.84, "as-received value must pass through");
  assert.equal(asReceived({ ...pci, basis: "kgC_per_Nm3", carbon: 0.537 }).carbon, 0.537, "gas value must pass through");

  console.log(`OK: ${confirmed.length} certificates from ${pdfs.length} PDFs give the same ${expected.month} pack as the CSV; bad rows rejected`);
}
main();
