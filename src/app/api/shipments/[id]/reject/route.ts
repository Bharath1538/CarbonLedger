import { canSeeMill, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, log } from "@/lib/db";
import type { ShipmentRow } from "@/lib/queries";

const RejectSchema = z.object({ reason: z.string().trim().min(5, "Give the mill a reason (at least 5 characters)") });

// Rejection sends nothing to Stripe: no verified data, no charge.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole("verifier");
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  const parsed = RejectSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const d = db();
  const s = d.prepare("SELECT * FROM shipments WHERE id = ?").get(Number(id)) as ShipmentRow | undefined;
  if (!s || !canSeeMill(user, s.mill_id)) return NextResponse.json({ error: "Shipment not found" }, { status: 404 });
  if (s.status !== "submitted") return NextResponse.json({ error: `${s.code} is already ${s.status}` }, { status: 409 });
  d.prepare("UPDATE shipments SET status = 'failed', verifier_note = ?, decided_at = ? WHERE id = ?")
    .run(parsed.data.reason, new Date().toISOString(), s.id);
  log(user.name, `Rejected ${s.code}: ${parsed.data.reason}. Nothing billed.`);
  return NextResponse.json({ ok: true });
}
