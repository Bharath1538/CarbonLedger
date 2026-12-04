import { NextResponse } from "next/server";
import { db, log, missingEvidence } from "@/lib/db";
import { stripe, METER_EVENT_NAME } from "@/lib/stripe";
import type { ImporterRow, ShipmentRow } from "@/lib/queries";

// THE TRUST RULE: a meter event (= something billable) is only ever created here,
// after the verifier approves, and only if every required document is on file.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = db();
  const s = d.prepare("SELECT * FROM shipments WHERE id = ?").get(Number(id)) as ShipmentRow | undefined;
  if (!s) return NextResponse.json({ error: "Shipment not found" }, { status: 404 });
  if (s.status !== "submitted") {
    return NextResponse.json({ error: `${s.code} is already ${s.status}` }, { status: 409 });
  }
  const missing = missingEvidence(s.activity_id);
  if (missing.length) {
    return NextResponse.json({ error: `Cannot verify ${s.code}: missing ${missing.join(", ")}` }, { status: 422 });
  }
  const importer = d.prepare("SELECT * FROM importers WHERE id = ?").get(s.importer_id) as ImporterRow;

  // Idempotency: a retry never double-bills. Scoped to the customer because Stripe keeps
  // identifiers for a while, and a demo reset (new customer) reuses the same shipment codes.
  const identifier = `${importer.stripe_customer_id}_shipment_${s.code}`;
  try {
    await stripe().billing.meterEvents.create({
      event_name: METER_EVENT_NAME,
      identifier,
      payload: { stripe_customer_id: importer.stripe_customer_id, value: String(Math.round(s.tonnes)) },
    });
  } catch (err) {
    const message = (err as { message?: string }).message ?? "Stripe error";
    return NextResponse.json({ error: `Meter event failed: ${message}` }, { status: 502 });
  }

  d.prepare("UPDATE shipments SET status = 'verified', meter_event_identifier = ?, decided_at = ?, verifier_note = ? WHERE id = ?")
    .run(identifier, new Date().toISOString(), "All source documents traced and consistent.", s.id);
  log("verifier", `Approved ${s.code}. Meter event sent: ${Math.round(s.tonnes)} verified tonnes`);
  return NextResponse.json({ ok: true, identifier });
}
