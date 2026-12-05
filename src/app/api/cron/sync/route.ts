import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { runDueSyncs } from "@/lib/connectors/autosync";

export const dynamic = "force-dynamic";

// Automatic monthly sync for a hosting platform's cron: Authorization: Bearer <CRON_SECRET>.
// Outside production, {"today": "YYYY-MM-DD"} runs the check as if it were that day (for testing).
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret) return NextResponse.json({ error: "Set CRON_SECRET" }, { status: 503 });
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { today?: string };
  let now = new Date();
  if (body.today && process.env.NODE_ENV !== "production") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.today)) return NextResponse.json({ error: "today must be YYYY-MM-DD" }, { status: 400 });
    now = new Date(`${body.today}T12:00:00Z`);
  }
  return NextResponse.json({ ran: now.toISOString().slice(0, 10), results: await runDueSyncs(now) });
}
