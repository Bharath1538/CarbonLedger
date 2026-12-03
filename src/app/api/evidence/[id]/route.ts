import fs from "node:fs";
import path from "node:path";
import { db, UPLOAD_DIR } from "@/lib/db";

// Lets the verifier open a document; the stored hash is shown next to it in the UI.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = db().prepare("SELECT filename, stored_as FROM evidence WHERE id = ?").get(Number(id)) as
    | { filename: string; stored_as: string }
    | undefined;
  if (!row) return new Response("Not found", { status: 404 });
  const file = path.join(UPLOAD_DIR, path.basename(row.stored_as));
  if (!fs.existsSync(file)) return new Response("File missing", { status: 404 });
  return new Response(fs.readFileSync(file), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `inline; filename="${row.filename}"`,
    },
  });
}
