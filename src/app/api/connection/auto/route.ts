import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { connectionView, setAutoSync } from "@/lib/connectors/connection";

const Settings = z.object({ autoSync: z.boolean(), syncDay: z.number().int().min(1, "Day 1 to 28").max(28, "Day 1 to 28") });

// Automatic sync on/off and the day of the month it runs.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const mill = user.mill_id ? db().prepare("SELECT mill_id AS id FROM connections WHERE mill_id = ? AND source != 'upload'").get(user.mill_id) as { id: number } | undefined : undefined;
  if (!mill) return NextResponse.json({ error: "Connect Odoo, Tally or SAP first" }, { status: 400 });
  const parsed = Settings.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  setAutoSync(mill.id, parsed.data.autoSync, parsed.data.syncDay);
  return NextResponse.json({ ok: true, connection: connectionView(mill.id) });
}
