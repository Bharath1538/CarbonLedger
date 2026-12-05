import { millOf, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, log } from "@/lib/db";
import { DEFAULTS_7208 } from "@/lib/cbam";

const Body = z.object({
  country: z.string().refine((c) => c in DEFAULTS_7208, "No CN 7208 default value for that country"),
});

// Mill sets its country of origin; this picks the EU default value its savings are measured against.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, { status: 400 });
  }
  const d = db();
  const mill = millOf(user);
  if (!mill) return NextResponse.json({ error: "No mill on this account" }, { status: 400 });
  // Verified shipments were reported against the old default; changing it would rewrite their savings.
  if (d.prepare("SELECT 1 FROM shipments WHERE mill_id = ? AND status = 'verified'").get(mill.id)) {
    return NextResponse.json({ error: "Country is locked: this mill already has verified shipments" }, { status: 409 });
  }
  const { country } = parsed.data;
  d.prepare("UPDATE mills SET country = ? WHERE id = ?").run(country, mill.id);
  log("mill", `Country of origin set to ${DEFAULTS_7208[country].name} (CN 7208 default ${DEFAULTS_7208[country].value} t CO₂e/t)`);
  return NextResponse.json({ ok: true });
}
