import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.join(process.cwd(), "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

// Evidence a verifier needs before a month can be signed off.
export const REQUIRED_EVIDENCE = ["coal_invoice", "gas_invoice", "limestone_invoice", "production_log"] as const;
export type EvidenceKind = (typeof REQUIRED_EVIDENCE)[number];
export const EVIDENCE_LABELS: Record<EvidenceKind, string> = {
  coal_invoice: "Coking coal invoice",
  gas_invoice: "Natural gas invoice",
  limestone_invoice: "Limestone invoice",
  production_log: "Production log",
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS importers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT, country TEXT,
  stripe_customer_id TEXT, subscription_id TEXT,
  commitment_paid INTEGER NOT NULL DEFAULT 0, credit_grant_id TEXT,
  report_unlocked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mills (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT, country TEXT, cn_code TEXT, route TEXT
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, mill_id INTEGER NOT NULL, month TEXT NOT NULL,
  coking_coal REAL NOT NULL, natural_gas REAL NOT NULL, limestone REAL NOT NULL,
  production_t REAL NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (mill_id, month)
);
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY, activity_id INTEGER NOT NULL, kind TEXT NOT NULL,
  filename TEXT NOT NULL, stored_as TEXT NOT NULL, sha256 TEXT NOT NULL, uploaded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, mill_id INTEGER NOT NULL, importer_id INTEGER NOT NULL,
  activity_id INTEGER NOT NULL, cn_code TEXT NOT NULL, tonnes REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft', see REAL, verifier_note TEXT,
  meter_event_identifier TEXT, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY, stripe_id TEXT UNIQUE NOT NULL, type TEXT NOT NULL,
  summary TEXT, received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_log (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, message TEXT NOT NULL
);
`;

const globalForDb = globalThis as unknown as { __clDb?: Database.Database };

export function db(): Database.Database {
  if (!globalForDb.__clDb) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const d = new Database(path.join(DATA_DIR, "carbonledger.db"));
    d.pragma("journal_mode = WAL");
    d.exec(SCHEMA);
    globalForDb.__clDb = d;
  }
  return globalForDb.__clDb;
}

export function getSetting(key: string): string | undefined {
  const row = db().prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

export function setSetting(key: string, value: string) {
  db().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function log(actor: string, message: string) {
  db().prepare("INSERT INTO app_log (at, actor, message) VALUES (?, ?, ?)").run(new Date().toISOString(), actor, message);
}

export function missingEvidence(activityId: number): EvidenceKind[] {
  const have = new Set(
    (db().prepare("SELECT kind FROM evidence WHERE activity_id = ?").all(activityId) as { kind: string }[]).map((r) => r.kind),
  );
  return REQUIRED_EVIDENCE.filter((k) => !have.has(k));
}
