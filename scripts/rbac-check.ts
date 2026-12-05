// Access check against the running app (npm run demo, after npm run setup -- --reset):
//   npx tsx scripts/rbac-check.ts
// Signs in as every demo account and checks each sees only its own data and is refused everything else.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const APP = process.env.APP_URL ?? "http://localhost:3000";
const accounts = Object.fromEntries(fs.readFileSync(path.join(process.cwd(), "data", "demo-accounts.txt"), "utf8").split("\n")
  .map((l) => l.trim().split(/\s+/)).filter((p) => p[1]?.includes("@")).map((p) => [p[1], p[2]]));
type Res = { status: number; json: Record<string, unknown> & { error?: string }; headers: Headers };

async function call(path: string, cookie = "", init: RequestInit = {}): Promise<Res> {
  for (;;) {
    const res = await fetch(APP + path, { redirect: "manual", ...init, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(init.headers as object) } });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, (Number(res.headers.get("retry-after")) || 5) * 1000)); continue; } // sign-in limiter
    return { status: res.status, json: await res.json().catch(() => ({})), headers: res.headers };
  }
}
const post = (p: string, cookie: string, body: unknown = {}) => call(p, cookie, { method: "POST", body: JSON.stringify(body) });
async function signIn(email: string, password = accounts[email]) {
  const r = await post("/api/auth/login", "", { email, password });
  assert.equal(r.status, 200, `sign in ${email}: ${r.json.error}`);
  const set = r.headers.get("set-cookie") ?? "";
  assert.match(set, /HttpOnly/i, "session cookie is HttpOnly");
  assert.match(set, /SameSite=lax/i, "session cookie is SameSite=Lax");
  return /cl_session=[^;]+/.exec(set)![0];
}
type State = { shipments: { id: number; code: string; mill_id: number; mill_name: string; importer_name: string }[]; months: { month: string; mill_id: number; mill_name: string }[];
  importers: { id: number; name: string }[]; events: unknown[]; importer: { name: string } | null; mill: { name: string } | null };
const state = async (cookie: string) => (await call("/api/state", cookie)).json as unknown as State;
const codes = (s: State) => s.shipments.map((x) => x.code).sort().join(",");
/** Only this mill's / importer's shipments, and at least the demo ones (other runs may add more). */
function only(s: State, field: "mill_name" | "importer_name", name: string, demo: string[], who: string) {
  assert.ok(s.shipments.length && s.shipments.every((x) => x[field] === name), `${who}: only ${name}'s shipments (got ${codes(s)})`);
  for (const c of demo) assert.ok(s.shipments.some((x) => x.code === c), `${who}: sees ${c}`);
}
const forbidden = (r: Res, what: string) => assert.ok(r.status === 401 || r.status === 403 || r.status === 404, `${what} must be refused (got ${r.status})`);

async function main() {
  // Signed out: no data, pages go to Home.
  assert.equal((await call("/api/state")).status, 401, "signed out: no state");
  for (const p of ["/mill", "/verifier", "/importer", "/provider", "/team"]) {
    const r = await call(p);
    assert.ok([307, 308].includes(r.status) && r.headers.get("location")?.includes("/?signin=1"), `signed out ${p} -> Home`);
  }
  assert.equal((await post("/api/auth/login", "", { email: "mill@kaveri.demo", password: "wrong-password" })).status, 401, "wrong password refused");
  assert.equal((await post("/api/auth/login", "", { email: "nobody@x.demo", password: "whatever-123" })).json.error, "Wrong email or password", "unknown email: same answer");

  const admin = await signIn("admin@carbonledger.demo");
  const all = await state(admin);
  const kaveri = all.shipments.find((s) => s.code.startsWith("KS-"))!.mill_id;
  const anatolia = all.shipments.find((s) => s.code.startsWith("AC-"))!.mill_id;
  for (const c of ["AC-2201", "KS-2201", "KS-2202"]) assert.ok(all.shipments.some((x) => x.code === c), `admin sees ${c}`);
  assert.ok(all.events, "admin sees Stripe events");

  // Mill: own mill only.
  const millK = await signIn("mill@kaveri.demo");
  const sK = await state(millK);
  only(sK, "mill_name", "Kaveri Steel Ltd", ["KS-2201", "KS-2202"], "Kaveri mill");
  assert.ok(sK.months.every((m) => m.mill_id === kaveri) && sK.mill?.name === "Kaveri Steel Ltd", "Kaveri mill: own months only");
  assert.deepEqual(sK.events, [], "mill: no Stripe events");
  assert.equal((await call("/api/datapacks/2026-11", millK)).json.month, "2026-11", "mill opens its own month");
  const fileId = ((await call("/api/datapacks/2026-11", millK)).json.files as { id: number }[])[0].id;
  const millA = await signIn("mill@anatolia.demo");
  const sA = await state(millA);
  only(sA, "mill_name", "Anatolia Celik A.S.", ["AC-2201"], "Anatolia mill");
  forbidden(await call(`/api/files/${fileId}`, millA), "Anatolia downloading Kaveri's file");
  forbidden(await call(`/api/datapacks/2026-11?mill=${kaveri}`, millA).then((r) => (r.json.files as { id: number }[])?.some((f) => f.id === fileId) ? { ...r, status: 200 } : { ...r, status: 403 }), "Anatolia reading Kaveri's month");
  for (const [p, m] of [["/api/invoice/preview", "GET"], ["/api/payments", "GET"], ["/api/admin/verifiers", "GET"], [`/api/shipments/${all.shipments[0].id}/verify`, "POST"], ["/api/checkout/commitment", "POST"]]) {
    forbidden(await call(p, millK, { method: m }), `mill ${m} ${p}`);
  }
  assert.equal((await call("/importer", millK)).headers.get("location")?.endsWith("/mill"), true, "mill opening /importer -> /mill");

  // Importer: own shipments only, no ERP, no month data, no other importer.
  const impR = await signIn("importer@rheinstahl.demo");
  const sR = await state(impR);
  only(sR, "importer_name", "Rheinstahl Handel GmbH", ["KS-2201", "KS-2202"], "Rheinstahl");
  assert.equal(sR.importer?.name, "Rheinstahl Handel GmbH");
  const impL = await signIn("importer@lombardia.demo");
  only(await state(impL), "importer_name", "Lombardia Acciai S.p.A.", ["AC-2201"], "Lombardia");
  const pay = (await call("/api/payments", impR)).json as { payments: { fee: unknown }[]; provider: { balance_available: unknown[] } };
  assert.ok(pay.payments.every((p) => p.fee == null) && !pay.provider.balance_available.length, "importer: no Stripe fees or account balance");
  for (const [p, m] of [["/api/connection", "GET"], ["/api/datapacks/2026-11", "GET"], ["/api/shipments", "POST"], ["/api/admin/verifiers", "GET"], [`/api/files/${fileId}`, "GET"]]) {
    forbidden(await call(p, impR, { method: m }), `importer ${m} ${p}`);
  }

  // Verifier: assigned mills only.
  const vT = await signIn("verifier@tuv.demo");
  only(await state(vT), "mill_name", "Kaveri Steel Ltd", ["KS-2201", "KS-2202"], "TÜV verifier");
  assert.equal((await call(`/api/datapacks/2026-11?mill=${kaveri}`, vT)).status, 200, "verifier reads an assigned mill's month");
  forbidden(await call(`/api/datapacks/2026-11?mill=${anatolia}`, vT), "verifier reading an unassigned mill");
  const acId = all.shipments.find((s) => s.code === "AC-2201")!.id;
  forbidden(await post(`/api/shipments/${acId}/reject`, vT, { reason: "should not be allowed" }), "verifier rejecting an unassigned mill's shipment");
  const vB = await signIn("verifier@bureau.demo");
  only(await state(vB), "mill_name", "Anatolia Celik A.S.", ["AC-2201"], "Bureau verifier");
  for (const [p, m] of [["/api/connection", "GET"], ["/api/shipments", "POST"], ["/api/invoice/preview", "GET"], ["/api/admin/verifiers", "GET"]]) {
    forbidden(await call(p, vT, { method: m }), `verifier ${m} ${p}`);
  }

  // Registration: a new mill gets its own empty mill; a new verifier sees nothing until assigned.
  const stamp = Date.now();
  const reg = await post("/api/auth/register", "", { role: "mill", name: "Test Owner", email: `new-mill-${stamp}@test.demo`, password: "long-enough-pass", company: "New Test Mill", city: "Pune", country: "IN" });
  assert.equal(reg.status, 200, `register mill: ${reg.json.error}`);
  const newMill = /cl_session=[^;]+/.exec(reg.headers.get("set-cookie") ?? "")![0];
  const sN = await state(newMill);
  assert.ok(sN.mill?.name === "New Test Mill" && !sN.shipments.length && !sN.months.length, "new mill starts empty");
  assert.equal((await post("/api/auth/register", "", { role: "mill", name: "Second Owner", email: `new-mill-${stamp}@test.demo`, password: "long-enough-pass", company: "Dup", city: "Pune", country: "IN" })).status, 409, "duplicate email refused");
  assert.equal((await post("/api/auth/register", "", { role: "admin", name: "Would Be Admin", email: `adm-${stamp}@test.demo`, password: "long-enough-pass" })).status, 400, "admin can't be registered");
  const regV = await post("/api/auth/register", "", { role: "verifier", name: "New Verifier", email: `new-ver-${stamp}@test.demo`, password: "long-enough-pass" });
  const newV = /cl_session=[^;]+/.exec(regV.headers.get("set-cookie") ?? "")![0];
  assert.equal((await state(newV)).shipments.length, 0, "new verifier sees nothing until assigned");

  // Log out ends the session.
  await post("/api/auth/logout", millK);
  assert.equal((await call("/api/state", millK)).status, 401, "old session refused after log out");
  console.log("Access check: signed out, mill x2, importer x2, verifier x2, admin, registration, log out: OK");
}
main().catch((e) => { console.error(e); process.exit(1); });
