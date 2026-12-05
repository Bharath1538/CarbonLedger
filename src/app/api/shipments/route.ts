import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, log } from "@/lib/db";
import type { MonthRow } from "@/lib/queries";

const ShipmentSchema = z.object({
  code: z.string().trim().min(2).max(20),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  tonnes: z.coerce.number().positive("Tonnes must be more than 0"),
  importerId: z.coerce.number().int().positive("Choose the importer"),
});

// Mill submits a shipment for verification; its emissions per tonne come from that month's mass balance.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const parsed = ShipmentSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  }
  const { code, month, tonnes, importerId } = parsed.data;
  const d = db();
  const m = d.prepare("SELECT * FROM months WHERE mill_id = ? AND month = ?").get(user.mill_id, month) as MonthRow | undefined;
  if (!m) return NextResponse.json({ error: `No data pack imported for ${month}` }, { status: 404 });
  const importer = d.prepare("SELECT id FROM importers WHERE id = ?").get(importerId) as { id: number } | undefined;
  if (!importer) return NextResponse.json({ error: "Choose the importer" }, { status: 400 });
  if (d.prepare("SELECT 1 FROM shipments WHERE code = ?").get(code)) {
    return NextResponse.json({ error: `Shipment ${code} already exists` }, { status: 409 });
  }
  if (m.hrc_t != null) {
    const already = (d.prepare("SELECT COALESCE(SUM(tonnes), 0) t FROM shipments WHERE month_id = ? AND status != 'failed'").get(m.id) as { t: number }).t;
    if (already + tonnes > m.hrc_t) {
      return NextResponse.json({ error: `Only ${Math.floor(m.hrc_t - already).toLocaleString("en-GB")} t of ${month} coil is left to ship` }, { status: 422 });
    }
  }
  d.prepare(
    "INSERT INTO shipments (code, mill_id, importer_id, month_id, cn_code, tonnes, status, see) VALUES (?, ?, ?, ?, '7208', ?, 'submitted', ?)",
  ).run(code, m.mill_id, importer.id, m.id, tonnes, m.see);
  log(user.name, `Submitted ${code}: ${tonnes.toLocaleString("en-GB")} t of ${month} coil for verification`);
  return NextResponse.json({ ok: true });
}
