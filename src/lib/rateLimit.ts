import { NextResponse } from "next/server";

/** Requests allowed per client in any rolling 60 seconds. Change the numbers here. */
export const LIMITS_PER_MINUTE = {
  uploads: 10, // CSV / Excel data packs, sample pack
  pdf: 5, // PDF lab certificates (each one is a paid Groq call); route arrives with the PDF import PR
  payments: 30, // Stripe checkout, reconcile, payments and invoice views
  auth: 10, // registration attempts (each importer registration creates a Stripe customer)
  ai: 10, // AI suggestions (item codes, issue notes): each one is a Groq call
};
export type Bucket = keyof typeof LIMITS_PER_MINUTE;

const WINDOW_MS = 60_000;

// shortcut: in-memory, one server process only; move to Redis if the app runs on more than one instance.
const g = globalThis as unknown as { __clRate?: Map<string, number[]> };
const hits = (g.__clRate ??= new Map<string, number[]>());

/** Sliding-window log: counts this client's requests in the last 60 s, at the moment of the request. */
export function check(key: string, limit: number, now = Date.now()): { ok: boolean; retryAfterSec: number } {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000)) };
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 10_000) for (const [k, ts] of hits) if (!ts.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return { ok: true, retryAfterSec: 0 };
}

// shortcut: trusts x-forwarded-for, which a client can fake unless a proxy (e.g. Vercel) overwrites it.
function clientId(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

/** Call first in a route: returns a 429 response to send back, or null to carry on. */
export function rateLimit(req: Request, bucket: Bucket): NextResponse | null {
  const { ok, retryAfterSec } = check(`${bucket}:${clientId(req)}`, LIMITS_PER_MINUTE[bucket]);
  if (ok) return null;
  return NextResponse.json(
    { error: `Too many requests. Try again in ${retryAfterSec} s.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}
