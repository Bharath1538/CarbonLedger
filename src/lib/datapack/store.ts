import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db, log, UPLOAD_DIR } from "../db";
import { detectKind, parsePack, PackError, FILE_KINDS, type FileKind, type Pack } from "./parse";
import { computeMonth, detectIssues, type MonthResult, type NoteSource, type Resolution } from "./engine";
import { excelToCsv, isExcel, parseCsv, toCsv } from "./csv";
import { CERT_COLUMNS, type CertRow } from "./pdfcert";

export interface IncomingFile { filename: string; content: Buffer }

export interface PackRow { id: number; mill_id: number; month: string; data_json: string; created_at: string }
export interface FileRow { id: number; pack_id: number; kind: FileKind; filename: string; sha256: string; rows: number; uploaded_at: string }

/** Parse, hash and store a month-end data pack (the five exports).
 * pdfCerts: lab certificates read from PDFs and confirmed by the mill; they replace the lab-certificate export. */
export function importPack(millId: number, incoming: IncomingFile[], actor = "mill", pdfCerts?: { rows: CertRow[]; pdfs: IncomingFile[] }) {
  const byKind: Partial<Record<FileKind, { file: IncomingFile; text: string }>> = {};
  const unknown: string[] = [];
  for (const f of incoming) {
    let text: string;
    try {
      text = isExcel(f.filename) ? excelToCsv(f.content) : f.content.toString("utf8");
    } catch {
      throw new PackError(`Could not open ${f.filename} as an Excel file (damaged or password-protected?)`);
    }
    const kind = detectKind(text);
    if (!kind) unknown.push(f.filename);
    else byKind[kind] = { file: f, text };
  }
  if (unknown.length) {
    throw new PackError(`Could not recognise ${unknown.join(", ")}. Expected the 5 exports: ${FILE_KINDS.map((k) => k.label).join(", ")}.`);
  }
  if (pdfCerts) {
    if (byKind.lab_certificates) throw new PackError("Lab certificates came both as an export and as PDFs; upload one or the other");
    const text = toCsv([...CERT_COLUMNS], pdfCerts.rows.map((r) => CERT_COLUMNS.map((c) => r[c])));
    byKind.lab_certificates = { file: { filename: "lab_certificates_confirmed_from_pdf.csv", content: Buffer.from(text, "utf8") }, text };
  }
  const pack = parsePack(Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, v!.text])) as Partial<Record<FileKind, string>>);

  const d = db();
  if (d.prepare("SELECT 1 FROM datapacks WHERE mill_id = ? AND month = ?").get(millId, pack.month)) {
    throw new PackError(`${pack.month} has already been imported`);
  }
  const now = new Date().toISOString();
  const packId = Number(
    d.prepare("INSERT INTO datapacks (mill_id, month, data_json, created_at) VALUES (?, ?, ?, ?)")
      .run(millId, pack.month, JSON.stringify(pack), now).lastInsertRowid,
  );
  const store = (kind: string, file: IncomingFile, rows: number) => {
    const sha256 = crypto.createHash("sha256").update(file.content).digest("hex");
    const safe = path.basename(file.filename).replace(/[^\w.\-]/g, "_");
    const storedAs = `${sha256.slice(0, 16)}-${safe}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, storedAs), file.content);
    d.prepare("INSERT INTO pack_files (pack_id, kind, filename, stored_as, sha256, rows, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(packId, kind, safe, storedAs, sha256, rows, now);
  };
  for (const [kind, v] of Object.entries(byKind)) store(kind, v!.file, parseCsv(v!.text).length);
  for (const pdf of pdfCerts?.pdfs ?? []) store("lab_certificate_pdf", pdf, pdfCerts!.rows.filter((r) => r.Source_PDF === pdf.filename).length);
  if (pdfCerts) log(actor, `${pdfCerts.rows.length} lab certificate(s) read from ${pdfCerts.pdfs.length} PDF(s) by an LLM (Groq); every value confirmed by the mill before import.`);
  const result = refreshMonth(packId);
  log(actor, `Imported ${pack.month} data pack: ${pack.receipts.length} goods receipts, ${pack.certs.length} lab certificates, ${pack.meter.length} meter days. ${result.openBlocking} issue(s) to resolve.`);
  return { packId, month: pack.month, result };
}

export function packByMonth(millId: number, month: string): PackRow | undefined {
  return db().prepare("SELECT * FROM datapacks WHERE mill_id = ? AND month = ?").get(millId, month) as PackRow | undefined;
}

export function resolutionsFor(packId: number): Resolution[] {
  return db().prepare("SELECT key, action, note, actor, at, note_source FROM resolutions WHERE pack_id = ? ORDER BY at").all(packId) as Resolution[];
}

export function computeForPack(packId: number): { pack: Pack; result: MonthResult } {
  const row = db().prepare("SELECT * FROM datapacks WHERE id = ?").get(packId) as PackRow;
  const pack = JSON.parse(row.data_json) as Pack;
  return { pack, result: computeMonth(pack, resolutionsFor(packId)) };
}

/** Recompute a month and cache the summary; also refresh undecided shipments of that month. */
export function refreshMonth(packId: number): MonthResult {
  const d = db();
  const row = d.prepare("SELECT * FROM datapacks WHERE id = ?").get(packId) as PackRow;
  const { result } = computeForPack(packId);
  d.prepare(`INSERT INTO months (mill_id, month, pack_id, hrc_t, co2_t, see, ready, open_issues, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(mill_id, month) DO UPDATE SET pack_id = excluded.pack_id, hrc_t = excluded.hrc_t, co2_t = excluded.co2_t,
               see = excluded.see, ready = excluded.ready, open_issues = excluded.open_issues, updated_at = excluded.updated_at`)
    .run(row.mill_id, row.month, packId, result.hrc_t, result.complete ? result.co2_t : null, result.see, result.ready ? 1 : 0, result.openBlocking, new Date().toISOString());
  const monthId = (d.prepare("SELECT id FROM months WHERE mill_id = ? AND month = ?").get(row.mill_id, row.month) as { id: number }).id;
  d.prepare("UPDATE shipments SET see = ? WHERE month_id = ? AND status = 'submitted'").run(result.see, monthId);
  return result;
}

export class ResolveError extends Error {}

export function resolveIssue(packId: number, key: string, action: string, actor: string, note: string, noteSource: NoteSource = "mill") {
  const { pack } = computeForPack(packId);
  const issue = detectIssues(pack).find((i) => i.key === key);
  if (!issue) throw new ResolveError("Unknown issue");
  const chosen = issue.actions.find((a) => a.id === action);
  if (!chosen) throw new ResolveError("That action is not allowed for this issue");
  const locked = db().prepare(
    "SELECT 1 FROM shipments s JOIN months m ON m.id = s.month_id WHERE m.pack_id = ? AND s.status = 'verified'",
  ).get(packId);
  if (locked) throw new ResolveError("This month has a verified shipment; its data is locked");
  const source = note ? noteSource : "mill";
  db().prepare(`INSERT INTO resolutions (pack_id, key, action, note, actor, at, note_source) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(pack_id, key) DO UPDATE SET action = excluded.action, note = excluded.note, actor = excluded.actor, at = excluded.at, note_source = excluded.note_source`)
    .run(packId, key, action, note, actor, new Date().toISOString(), source);
  const result = refreshMonth(packId);
  const by = source === "ai" ? " (note drafted by AI, approved by the mill)" : source === "ai_edited" ? " (note drafted by AI, edited by the mill)" : "";
  log(actor, `${pack.month} · ${issue.title} → ${chosen.label}${note ? ` · "${note}"${by}` : ""}`);
  return result;
}

export function filesFor(packId: number): FileRow[] {
  return db().prepare("SELECT id, pack_id, kind, filename, sha256, rows, uploaded_at FROM pack_files WHERE pack_id = ? ORDER BY id").all(packId) as FileRow[];
}

export function storedFile(id: number): { filename: string; path: string; millId: number } | undefined {
  const row = db().prepare("SELECT f.filename, f.stored_as, p.mill_id FROM pack_files f JOIN datapacks p ON p.id = f.pack_id WHERE f.id = ?").get(id) as
    { filename: string; stored_as: string; mill_id: number } | undefined;
  return row ? { filename: row.filename, path: path.join(UPLOAD_DIR, path.basename(row.stored_as)), millId: row.mill_id } : undefined;
}
