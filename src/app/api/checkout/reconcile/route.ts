import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { z } from "zod";
import { db } from "@/lib/db";
import { stripe } from "@/lib/stripe";
import { grantCommitmentCredit } from "@/lib/billing";
import type { ImporterRow } from "@/lib/queries";

const Body = z.object({ session_id: z.string().startsWith("cs_").optional() });

// Safety net for the live demo: when the importer returns from Checkout, ask Stripe directly
// whether the session is paid. The webhook stays the primary path; this only fills a missed one.
export async function POST(req: Request) {
  const user = await requireRole("importer");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "payments");
  if (limited) return limited;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad session id" }, { status: 400 });
  const importer = db().prepare("SELECT * FROM importers WHERE id = ?").get(user.importer_id) as ImporterRow | undefined;
  if (!importer) return NextResponse.json({ error: "No importer on this account" }, { status: 400 });
  if (importer.credit_grant_id) return NextResponse.json({ ok: true, grant: importer.credit_grant_id, source: "already" });

  const s = stripe();
  const sessions = parsed.data.session_id
    ? [await s.checkout.sessions.retrieve(parsed.data.session_id)]
    : (await s.checkout.sessions.list({ customer: importer.stripe_customer_id, limit: 10 })).data;
  for (const session of sessions) {
    const grant = await grantCommitmentCredit(session);
    if (grant) return NextResponse.json({ ok: true, grant, source: "reconcile" });
  }
  return NextResponse.json({ ok: false, message: "No paid commitment found yet" });
}
