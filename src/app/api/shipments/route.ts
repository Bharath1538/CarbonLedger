import { NextResponse } from "next/server";
import { z } from "zod";
import { db, log } from "@/lib/db";
import { seePerTonne } from "@/lib/cbam";
import type { ActivityRow } from "@/lib/queries";

const ShipmentSchema = z.object({
  code: z.string().trim().min(2).max(20),
  activity_id: z.coerce.number().int().positive(),
  tonnes: z.coerce.number().positive("Tonnes must be more than 0"),
});

// Mill submits a shipment for verification. Its emissions per tonne come from the linked month.
export async function POST(req: Request) {
  const parsed = ShipmentSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  }
  const { code, activity_id, tonnes } = parsed.data;
  const d = db();
  const activity = d.prepare("SELECT * FROM activity WHERE id = ?").get(activity_id) as ActivityRow | undefined;
  if (!activity) return NextResponse.json({ error: "Unknown month" }, { status: 404 });
  const importer = d.prepare("SELECT id FROM importers ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!importer) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  if (d.prepare("SELECT 1 FROM shipments WHERE code = ?").get(code)) {
    return NextResponse.json({ error: `Shipment ${code} already exists` }, { status: 409 });
  }
  d.prepare(
    "INSERT INTO shipments (code, mill_id, importer_id, activity_id, cn_code, tonnes, status, see) VALUES (?, ?, ?, ?, '7208', ?, 'submitted', ?)",
  ).run(code, activity.mill_id, importer.id, activity.id, tonnes, seePerTonne(activity));
  log("mill", `Submitted ${code}: ${tonnes} t from ${activity.month} for verification`);
  return NextResponse.json({ ok: true });
}
