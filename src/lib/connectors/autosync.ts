// Automatic monthly sync: on each mill's sync day, pull last month from its ERP (Odoo, Tally, SAP).
// The pull checks the month is there and records the result; the month is imported when the mill adds
// the two plant files (lab certificates, gas meter), which the ERP does not hold.
// Runs hourly inside the server (src/instrumentation.ts) and from POST /api/cron/sync on a hosted setup.
import { db, log } from "../db";
import { isImported, lastMonth, pullMonth } from "./connection";

interface Due { mill_id: number; sync_day: number; needs_reconnect: number }

// shortcut: days are counted in UTC; use each mill's time zone once mills outside one region are on it.
export async function runDueSyncs(now = new Date()) {
  const month = lastMonth(now);
  const today = now.toISOString().slice(0, 10);
  const mills = db().prepare("SELECT mill_id, sync_day, needs_reconnect FROM connections WHERE source != 'upload' AND auto_sync = 1").all() as Due[];
  const out: { millId: number; month: string; status: string; detail?: string }[] = [];
  for (const m of mills) {
    if (now.getUTCDate() < m.sync_day || isImported(m.mill_id, month)) continue;
    // A refused login won't fix itself: wait for the mill to reconnect instead of retrying daily.
    if (m.needs_reconnect) { out.push({ millId: m.mill_id, month, status: "needs_reconnect" }); continue; }
    const run = db().prepare("SELECT status, checked_at FROM sync_runs WHERE mill_id = ? AND month = ?").get(m.mill_id, month) as
      { status: string; checked_at: string } | undefined;
    if (run?.status === "waiting_files" || run?.checked_at.slice(0, 10) === today) continue; // found, or already tried today
    try {
      const r = await pullMonth(m.mill_id, month);
      out.push({ millId: m.mill_id, month, status: r.status, detail: r.detail });
    } catch (err) {
      log("sync", `${month}: automatic pull failed: ${(err as Error).message}`);
      out.push({ millId: m.mill_id, month, status: "error", detail: (err as Error).message });
    }
  }
  return out;
}

const g = globalThis as unknown as { __clAutoSync?: ReturnType<typeof setInterval> };

/** Check every hour (and shortly after start-up); each mill is pulled at most once a day. */
export function startAutoSync() {
  if (g.__clAutoSync || process.env.CL_AUTO_SYNC === "off") return;
  const tick = () => runDueSyncs()
    .then((r) => { if (r.length) console.log(`[auto-sync] ${r.map((x) => `${x.month}: ${x.status}`).join(", ")}`); })
    .catch((err) => console.error("[auto-sync]", err));
  g.__clAutoSync = setInterval(tick, 60 * 60 * 1000);
  console.log("[auto-sync] started: checking connected ERPs every hour");
  setTimeout(tick, 15_000);
}
