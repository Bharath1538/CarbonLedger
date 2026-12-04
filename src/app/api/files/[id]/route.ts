import fs from "node:fs";
import { storedFile } from "@/lib/datapack/store";

// Source file exactly as uploaded (its SHA-256 is shown next to the link).
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const f = storedFile(Number(id));
  if (!f || !fs.existsSync(f.path)) return new Response("Not found", { status: 404 });
  return new Response(fs.readFileSync(f.path), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `inline; filename="${f.filename}"` },
  });
}
