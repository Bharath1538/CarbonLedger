import { millOf, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { ConnectionError, connectionView, lastMonth, pullMonth } from "@/lib/connectors/connection";

// "Check now": pull a month from the ERP right away, instead of waiting for the automatic sync.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "uploads"); // each call reads a month from the mill's ERP
  if (limited) return limited;
  const mill = millOf(user);
  if (!mill) return NextResponse.json({ error: "No mill on this account" }, { status: 400 });
  const { month } = (await req.json().catch(() => ({}))) as { month?: string };
  if (!month || !/^\d{4}-\d{2}$/.test(month) || month > lastMonth()) return NextResponse.json({ error: "Choose a month that has ended" }, { status: 400 });
  try {
    const result = await pullMonth(mill.id, month);
    return NextResponse.json({ ok: true, result, connection: connectionView(mill.id) });
  } catch (err) {
    if (err instanceof ConnectionError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
}
