import { canSeeMill, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { db, log } from "@/lib/db";
import { stripe, METER_EVENT_NAME, SAVINGS_METER_EVENT_NAME } from "@/lib/stripe";
import { grossSavingPerTonne } from "@/lib/cbam";
import { computeForPack } from "@/lib/datapack/store";
import type { ImporterRow, MonthRow, ShipmentRow } from "@/lib/queries";

// THE TRUST RULE: a meter event (= something billable) is only ever created here, after the
// verifier approves, and only if the month's data has no open blocking issue and passes its checks.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole("verifier");
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  const d = db();
  const s = d.prepare("SELECT * FROM shipments WHERE id = ?").get(Number(id)) as ShipmentRow | undefined;
  if (!s || !canSeeMill(user, s.mill_id)) return NextResponse.json({ error: "Shipment not found" }, { status: 404 });
  if (s.status !== "submitted") {
    return NextResponse.json({ error: `${s.code} is already ${s.status}` }, { status: 409 });
  }
  const month = d.prepare("SELECT * FROM months WHERE id = ?").get(s.month_id) as MonthRow;
  const { result } = computeForPack(month.pack_id); // recompute now; never trust a cached flag
  if (!result.ready || result.see == null) {
    const why = result.issues.filter((i) => i.severity === "blocking" && !i.resolution).map((i) => i.title);
    return NextResponse.json({ error: `Cannot verify ${s.code}: ${month.month} data is not ready (${why[0] ?? "checks failing"})` }, { status: 422 });
  }
  const importer = d.prepare("SELECT * FROM importers WHERE id = ?").get(s.importer_id) as ImporterRow;

  // Idempotency: a retry never double-bills. Scoped to the customer because Stripe keeps
  // identifiers for a while, and a demo reset (new customer) reuses the same shipment codes.
  const identifier = `${importer.stripe_customer_id}_shipment_${s.code}`;
  // Success fee basis: CBAM cost avoided on this shipment (default + mark-up vs verified actual), whole euros.
  const mill = d.prepare("SELECT country FROM mills WHERE id = ?").get(s.mill_id) as { country: string | null } | undefined;
  const savedEur = Math.round(grossSavingPerTonne(result.see, mill?.country ?? "IN", 2026) * s.tonnes);
  // Each event has its own identifier; if a retry finds one already recorded, that one counts as sent.
  const sendOnce = (event_name: string, id: string, value: number) =>
    stripe().billing.meterEvents.create({ event_name, identifier: id, payload: { stripe_customer_id: importer.stripe_customer_id, value: String(value) } })
      .catch((err: { message?: string }) => { if (!/already exists/i.test(err.message ?? "")) throw err; });
  try {
    await sendOnce(METER_EVENT_NAME, identifier, Math.round(s.tonnes));
    if (savedEur > 0) await sendOnce(SAVINGS_METER_EVENT_NAME, `${identifier}_savings`, savedEur);
  } catch (err) {
    const message = (err as { message?: string }).message ?? "Stripe error";
    return NextResponse.json({ error: `Meter event failed: ${message}` }, { status: 502 });
  }

  d.prepare("UPDATE shipments SET status = 'verified', see = ?, meter_event_identifier = ?, decided_at = ?, verifier_note = ? WHERE id = ?")
    .run(result.see, identifier, new Date().toISOString(), `Mass balance for ${month.month} traced to source exports; ${result.issues.filter((i) => i.resolution).length} mill decision(s) reviewed.`, s.id);
  log(user.name, `Approved ${s.code} at ${result.see.toFixed(3)} t CO₂e/t. Meter events sent: ${Math.round(s.tonnes)} verified tonnes` +
    (savedEur > 0 ? `, €${savedEur.toLocaleString("en-GB")} CBAM cost saved (success fee basis)` : "; no saving vs the default, so no success fee"));
  return NextResponse.json({ ok: true, identifier });
}
