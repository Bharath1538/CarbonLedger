import { NextResponse } from "next/server";
import { z } from "zod";
import { db, log } from "@/lib/db";
import { requireRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Admin: which mills each verifier reviews. A verifier sees only the shipments and data of assigned mills.
export async function GET() {
  const user = await requireRole("admin");
  if (user instanceof NextResponse) return user;
  const d = db();
  const verifiers = d.prepare("SELECT id, name, email FROM users WHERE role = 'verifier' ORDER BY name").all() as { id: number; name: string; email: string }[];
  const mills = d.prepare("SELECT id, name, country FROM mills ORDER BY name").all();
  const links = d.prepare("SELECT user_id, mill_id FROM verifier_mills").all() as { user_id: number; mill_id: number }[];
  return NextResponse.json({
    mills,
    verifiers: verifiers.map((v) => ({ ...v, millIds: links.filter((l) => l.user_id === v.id).map((l) => l.mill_id) })),
  });
}

const Body = z.object({ verifierId: z.number().int(), millId: z.number().int(), assigned: z.boolean() });

export async function POST(req: Request) {
  const user = await requireRole("admin");
  if (user instanceof NextResponse) return user;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid assignment" }, { status: 400 });
  const { verifierId, millId, assigned } = parsed.data;
  const d = db();
  const v = d.prepare("SELECT name FROM users WHERE id = ? AND role = 'verifier'").get(verifierId) as { name: string } | undefined;
  const m = d.prepare("SELECT name FROM mills WHERE id = ?").get(millId) as { name: string } | undefined;
  if (!v || !m) return NextResponse.json({ error: "Unknown verifier or mill" }, { status: 404 });
  if (assigned) d.prepare("INSERT OR IGNORE INTO verifier_mills (user_id, mill_id) VALUES (?, ?)").run(verifierId, millId);
  else d.prepare("DELETE FROM verifier_mills WHERE user_id = ? AND mill_id = ?").run(verifierId, millId);
  log(user.name, `${assigned ? "Assigned" : "Unassigned"} ${m.name} ${assigned ? "to" : "from"} verifier ${v.name}`);
  return NextResponse.json({ ok: true });
}
