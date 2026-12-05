// Self-check for automatic monthly sync (no app, no Stripe; a throwaway database):
//   npx tsx scripts/poc-erp/autosync-check.ts
// For Odoo, Tally and SAP (simulated): nothing before the sync day; data found -> waiting for the two plant
// files; one attempt a day; finishing imports the month; no data yet; ERP unreachable; login refused ->
// "Reconnect", paused until reconnected; late warning; credentials encrypted in the database file;
// "Sign in with SAP" (OAuth): approve on SAP's page, token renewal, access withdrawn -> sign in again.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cl-autosync-"));
process.chdir(tmp); // db() keeps its database under <cwd>/data
process.env.CL_SECRET_KEY = crypto.randomBytes(32).toString("base64");
process.env.CL_AUTO_SYNC = "off";
process.env.CL_ERP_TIMEOUT_MS = "1500"; // so the "ERP never answers" case below is quick

const month = "2026-06";
const day = (d: string) => new Date(`${d}T12:00:00Z`);

async function main() {
  const { db } = await import("../../src/lib/db");
  const { decrypt, encrypt } = await import("../../src/lib/secrets");
  const conn = await import("../../src/lib/connectors/connection");
  const { runDueSyncs } = await import("../../src/lib/connectors/autosync");
  const m = await import("./mocks");
  const millId = Number(db().prepare("INSERT INTO mills (name, city, country, cn_code, route) VALUES ('Demo mill', 'X', 'IN', '7208', 'C (BF/BOF)')").run().lastInsertRowid);
  const plant = () => { const f = m.seed(month).files; return [
    { filename: "lab.csv", content: Buffer.from(f.lab_certificates) }, { filename: "gas.csv", content: Buffer.from(f.gas_meter_daily) }]; };
  const run = () => db().prepare("SELECT status, attempts FROM sync_runs WHERE mill_id = ? AND month = ?").get(millId, month) as { status: string; attempts: number } | undefined;
  const reset = () => db().exec("DELETE FROM sync_runs; DELETE FROM resolutions; DELETE FROM pack_files; DELETE FROM months; DELETE FROM datapacks;");
  /** Change a saved credential behind the app's back, as if it were revoked in the ERP. */
  const tamper = (fn: (cfg: Record<string, any>) => void) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const r = db().prepare("SELECT config_json FROM connections WHERE mill_id = ?").get(millId) as { config_json: string };
    const cfg = JSON.parse(decrypt(r.config_json)); fn(cfg);
    db().prepare("UPDATE connections SET config_json = ? WHERE mill_id = ?").run(encrypt(JSON.stringify(cfg)), millId);
  };

  const odoo = await m.startMockOdoo(month), tally = await m.startMockTally(month), sap = await m.startMockSap(month);
  const erps = [
    { name: "Odoo", input: { source: "odoo" as const, url: odoo.url, database: "demo", apiKey: m.ODOO_KEY }, secret: m.ODOO_KEY,
      revoke: () => tamper((c) => { c.apiKey = "revoked"; }) },
    { name: "Tally", input: { source: "tally" as const, url: tally.url, company: m.TALLY_COMPANY, items: Object.entries(m.TALLY_ITEMS).map(([k, v]) => `${k} = ${v}`).join("\n") }, secret: null,
      revoke: () => tamper((c) => { c.company = "Renamed Co"; }) },
    { name: "SAP", input: { source: "sap" as const, url: `${sap.url}/sap/opu/odata/sap`, plant: m.SAP_PLANT, items: Object.entries(m.SAP_ITEMS).map(([k, v]) => `${k} = ${v}`).join("\n"),
      authType: "user" as const, user: m.SAP_USER, secret: m.SAP_PASSWORD }, secret: m.SAP_PASSWORD, revoke: () => tamper((c) => { c.auth.password = "changed"; }) },
  ];
  try {
    for (const e of erps) {
      reset();
      await conn.saveConnection(millId, conn.ConnectionInput.parse(e.input));
      if (e.secret) assert.ok(!fs.readFileSync(path.join(tmp, "data", "carbonledger.db")).includes(e.secret), `${e.name}: secret not stored in plain text`);

      assert.deepEqual(await runDueSyncs(day("2026-07-04")), [], `${e.name}: nothing before the sync day`);
      assert.equal((await runDueSyncs(day("2026-07-05")))[0]?.status, "waiting_files", `${e.name}: month found on the sync day`);
      assert.deepEqual(await runDueSyncs(day("2026-07-05")), [], `${e.name}: once a day`);
      assert.deepEqual(await runDueSyncs(day("2026-07-06")), [], `${e.name}: a found month is not pulled again`);
      const view = conn.connectionView(millId, day("2026-07-06")).sync!;
      assert.equal(view.runs[0].status, "waiting_files");

      await conn.syncMonth(millId, month, plant());
      assert.ok(conn.isImported(millId, month) && !run(), `${e.name}: the two files finish the month`);
      assert.deepEqual(await runDueSyncs(day("2026-07-07")), [], `${e.name}: an imported month is left alone`);

      reset(); // the month the ERP doesn't have yet
      assert.equal((await runDueSyncs(day("2026-06-05")))[0]?.status, "no_data", `${e.name}: no production yet`);
      assert.equal((await runDueSyncs(day("2026-06-06")))[0]?.status, "no_data", `${e.name}: tried again the next day`);
      assert.ok(conn.connectionView(millId, day("2026-06-10")).sync!.runs[0].late, `${e.name}: late warning by day 10`);

      reset();
      e.revoke();
      const r = (await runDueSyncs(day("2026-07-05")))[0];
      assert.equal(r?.status, "auth_failed", `${e.name}: refused login detected (${r?.detail})`);
      let v = conn.connectionView(millId, day("2026-07-05")).sync!;
      assert.ok(v.needsReconnect && v.lastError, `${e.name}: shows Reconnect`);
      assert.equal((await runDueSyncs(day("2026-07-06")))[0]?.status, "needs_reconnect", `${e.name}: paused until reconnected`);
      await assert.rejects(conn.syncMonth(millId, month, plant()), `${e.name}: Sync now also fails while revoked`);
      await conn.saveConnection(millId, conn.ConnectionInput.parse(e.input)); // the mill reconnects
      v = conn.connectionView(millId, day("2026-07-06")).sync!;
      assert.ok(!v.needsReconnect && !v.runs.length, `${e.name}: reconnect clears it`);
      assert.equal((await runDueSyncs(day("2026-07-06")))[0]?.status, "waiting_files", `${e.name}: syncing again after reconnect`);
      console.log(`${e.name}: sync day, found, once a day, finish with files, no data, late, refused login -> Reconnect -> resumed: OK`);
    }

    // "Sign in with SAP": the mill approves on SAP's own login page; CarbonLedger keeps a renewable token.
    reset();
    const redirectUri = "http://localhost:3000/api/connection/sap/callback";
    const signIn = async (decision = "allow") => {
      const page = new URL(conn.startSapSignIn(millId, conn.SapSignIn.parse({ url: `${sap.url}/sap/opu/odata/sap`, plant: m.SAP_PLANT,
        items: Object.entries(m.SAP_ITEMS).map(([k, v]) => `${k} = ${v}`).join("\n"), clientId: m.SAP_CLIENT_ID, clientSecret: m.SAP_CLIENT_SECRET }), redirectUri));
      assert.ok((await (await fetch(page)).text()).includes("asks for read access"), "SAP shows its login and approval page");
      const form = new URLSearchParams(page.searchParams); form.set("user", m.SAP_USER); form.set("password", m.SAP_PASSWORD); form.set("decision", decision);
      const res = await fetch(`${page.origin}${page.pathname}`, { method: "POST", body: form, redirect: "manual" });
      return new URL(res.headers.get("location")!).searchParams; // where SAP sends the mill back
    };
    assert.equal((await signIn("deny")).get("error"), "access_denied", "mill can refuse");
    const back = await signIn();
    assert.ok(back.get("code") && back.get("state"), "approval returns a code");
    await assert.rejects(conn.finishSapSignIn(millId, "forged-state", back.get("code")!, redirectUri), /expired or was already used/, "unknown state refused");
    await conn.finishSapSignIn(millId, back.get("state")!, back.get("code")!, redirectUri);
    await assert.rejects(conn.finishSapSignIn(millId, back.get("state")!, back.get("code")!, redirectUri), /already used/, "state is one use only");
    const stored = () => JSON.parse(decrypt((db().prepare("SELECT config_json FROM connections").get() as { config_json: string }).config_json)).auth.oauth;
    assert.equal(conn.connectionView(millId).sap?.authType, "oauth");
    assert.equal((await runDueSyncs(day("2026-07-05")))[0]?.status, "waiting_files", "OAuth: month pulled with the token");
    const before = stored().refreshToken;
    tamper((c) => { c.auth.oauth.expiresAt = 0; }); // access token expired
    db().exec("DELETE FROM sync_runs");
    assert.equal((await runDueSyncs(day("2026-07-05")))[0]?.status, "waiting_files", "OAuth: token renewed");
    assert.notEqual(stored().refreshToken, before, "renewed token saved");
    sap.revokeAccess(); // the mill's SAP admin withdraws the approval
    tamper((c) => { c.auth.oauth.expiresAt = 0; });
    db().exec("DELETE FROM sync_runs");
    const refused = (await runDueSyncs(day("2026-07-05")))[0];
    assert.equal(refused?.status, "auth_failed", "OAuth: withdrawn approval detected");
    assert.match(conn.connectionView(millId).sync!.lastError ?? "", /Sign in with SAP again/);
    const again = await signIn();
    await conn.finishSapSignIn(millId, again.get("state")!, again.get("code")!, redirectUri);
    assert.ok(!conn.connectionView(millId).sync!.needsReconnect, "signing in again clears Reconnect");
    assert.equal((await runDueSyncs(day("2026-07-06")))[0]?.status, "waiting_files", "OAuth: syncing again");
    console.log("Sign in with SAP: approve/deny, one-time state, token renewal saved, access withdrawn -> sign in again: OK");

    reset(); // ERP down
    await sap.close();
    const r = (await runDueSyncs(day("2026-07-05")))[0];
    assert.equal(r?.status, "unreachable", "unreachable ERP");
    assert.ok(!conn.connectionView(millId, day("2026-07-05")).sync!.needsReconnect, "unreachable is retried, not Reconnect");

    // An ERP that accepts the connection but never answers (seen with real TallyPrime) counts as unreachable.
    const hung = http.createServer(() => {}).listen(0, "127.0.0.1");
    await new Promise((r) => hung.once("listening", r));
    tamper((c) => { c.url = `http://127.0.0.1:${(hung.address() as { port: number }).port}/sap/opu/odata/sap`; });
    db().exec("DELETE FROM sync_runs");
    const t0 = Date.now();
    assert.equal((await runDueSyncs(day("2026-07-05")))[0]?.status, "unreachable", "ERP that never answers");
    assert.ok(Date.now() - t0 < 10_000, "gives up after the time limit");
    hung.closeAllConnections(); hung.close();

    // A connection saved before encryption existed is encrypted on first read.
    const saved = (db().prepare("SELECT config_json FROM connections WHERE mill_id = ?").get(millId) as { config_json: string }).config_json;
    db().prepare("UPDATE connections SET config_json = ? WHERE mill_id = ?").run(decrypt(saved), millId);
    conn.connectionView(millId);
    assert.ok((db().prepare("SELECT config_json FROM connections").get() as { config_json: string }).config_json.startsWith("enc:v1:"), "old row encrypted");
    console.log("Unreachable and never-answering ERP retried; plain-text credentials encrypted on first read: OK");
    console.log("Automatic sync: OK");
  } finally {
    await odoo.close(); await tally.close(); await sap.close().catch(() => {});
    process.chdir(os.tmpdir());
  }
}
main().catch((err) => { console.error(err); process.exit(1); });
