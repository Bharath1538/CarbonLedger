import fs from "node:fs";
import { storedFile } from "@/lib/datapack/store";
import { isExcel } from "@/lib/datapack/csv";

// Source file exactly as uploaded (its SHA-256 is shown next to the link).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const f = storedFile(Number(id));
  if (!f || !fs.existsSync(f.path)) return new Response("Not found", { status: 404 });
  // Excel can't be shown in the browser, so it downloads; CSV and PDF open inline.
  const pdf = /\.pdf$/i.test(f.filename);
  const type = isExcel(f.filename) ? "application/octet-stream" : pdf ? "application/pdf" : "text/csv; charset=utf-8";
  const disposition = isExcel(f.filename) ? "attachment" : "inline";
  return new Response(fs.readFileSync(f.path), {
    headers: { "Content-Type": type, "Content-Disposition": `${disposition}; filename="${f.filename}"` },
  });
}
