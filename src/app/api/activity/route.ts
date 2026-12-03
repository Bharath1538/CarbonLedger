import { NextResponse } from "next/server";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { db, log, REQUIRED_EVIDENCE, UPLOAD_DIR } from "@/lib/db";

const ActivitySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must look like 2026-12"),
  coking_coal: z.coerce.number().min(0),
  natural_gas: z.coerce.number().min(0),
  limestone: z.coerce.number().min(0),
  production_t: z.coerce.number().positive("Production must be more than 0 t"),
});

// Mill submits a month of activity data plus the documents behind it (multipart form).
export async function POST(req: Request) {
  const form = await req.formData();
  const parsed = ActivitySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  }
  const a = parsed.data;
  const d = db();
  const mill = d.prepare("SELECT id FROM mills ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!mill) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });

  const exists = d.prepare("SELECT id FROM activity WHERE mill_id = ? AND month = ?").get(mill.id, a.month);
  if (exists) return NextResponse.json({ error: `${a.month} is already recorded` }, { status: 409 });

  const activityId = Number(
    d.prepare("INSERT INTO activity (mill_id, month, coking_coal, natural_gas, limestone, production_t, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(mill.id, a.month, a.coking_coal, a.natural_gas, a.limestone, a.production_t, new Date().toISOString()).lastInsertRowid,
  );

  let files = 0;
  for (const kind of REQUIRED_EVIDENCE) {
    const file = form.get(kind);
    if (!(file instanceof File) || file.size === 0) continue;
    const buf = Buffer.from(await file.arrayBuffer());
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const safeName = path.basename(file.name).replace(/[^\w.\-]/g, "_");
    const storedAs = `${sha256.slice(0, 16)}-${safeName}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, storedAs), buf);
    d.prepare("INSERT INTO evidence (activity_id, kind, filename, stored_as, sha256, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(activityId, kind, safeName, storedAs, sha256, new Date().toISOString());
    files++;
  }
  log("mill", `Recorded ${a.month}: ${a.production_t.toLocaleString("en-GB")} t produced, ${files} document(s) attached`);
  return NextResponse.json({ ok: true, activityId });
}
