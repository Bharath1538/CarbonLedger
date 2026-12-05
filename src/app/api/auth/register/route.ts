import { NextResponse } from "next/server";
import { z } from "zod";
import { db, log } from "@/lib/db";
import { DEFAULTS_7208 } from "@/lib/cbam";
import { rateLimit } from "@/lib/rateLimit";
import { HOME_FOR, hashPassword, startSession } from "@/lib/auth";
import { createImporterInStripe, EU_COUNTRIES } from "@/lib/importerBilling";

// Registering creates a NEW company account owned by this person: a mill or an importer.
// A verifier starts with no mills; an admin assigns them. Admins are created by setup only.
const base = {
  name: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  password: z.string().min(10, "Password: at least 10 characters").max(200),
};
const company = z.string().trim().min(2, "Enter the company name").max(120);
const city = z.string().trim().min(2, "Enter the city").max(80);
const Body = z.discriminatedUnion("role", [
  z.object({ role: z.literal("mill"), ...base, company, city, country: z.string().refine((c) => c in DEFAULTS_7208, "Choose the mill's country") }),
  z.object({
    role: z.literal("importer"), ...base, company, city, country: z.string().refine((c) => c in EU_COUNTRIES, "Choose an EU country"),
    line1: z.string().trim().min(3, "Enter the street address").max(120), postalCode: z.string().trim().min(3, "Enter the postal code").max(20),
  }),
  z.object({ role: z.literal("verifier"), ...base }),
]);

export async function POST(req: Request) {
  const limited = rateLimit(req, "auth");
  if (limited) return limited;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const b = parsed.data;
  const d = db();
  if (d.prepare("SELECT 1 FROM users WHERE email = ?").get(b.email)) {
    return NextResponse.json({ error: "An account with this email already exists. Sign in instead." }, { status: 409 });
  }
  const passwordHash = await hashPassword(b.password);
  let millId: number | null = null;
  let importerId: number | null = null;
  if (b.role === "mill") {
    millId = Number(d.prepare("INSERT INTO mills (name, city, country, cn_code, route) VALUES (?, ?, ?, '7208', 'C (BF/BOF)')").run(b.company, b.city, b.country).lastInsertRowid);
  } else if (b.role === "importer") {
    let stripeIds: { customerId: string; subscriptionId: string };
    try {
      stripeIds = await createImporterInStripe({ name: b.company, email: b.email, line1: b.line1, city: b.city, postalCode: b.postalCode, country: b.country });
    } catch (err) {
      return NextResponse.json({ error: `Could not set up billing for this importer: ${(err as Error).message}` }, { status: 502 });
    }
    importerId = Number(d.prepare("INSERT INTO importers (name, city, country, stripe_customer_id, subscription_id) VALUES (?, ?, ?, ?, ?)")
      .run(b.company, b.city, b.country, stripeIds.customerId, stripeIds.subscriptionId).lastInsertRowid);
  }
  const userId = Number(d.prepare("INSERT INTO users (email, password_hash, name, role, mill_id, importer_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(b.email, passwordHash, b.name, b.role, millId, importerId, new Date().toISOString()).lastInsertRowid);
  log("auth", `New ${b.role} account: ${b.name}${"company" in b ? ` (${b.company})` : ""}`);
  const res = NextResponse.json({ ok: true, redirect: HOME_FOR[b.role] });
  startSession(res, userId);
  return res;
}
