import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.join(process.cwd(), "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

const SCHEMA_VERSION = "2";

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
-- One month-end data pack per mill and month: the parsed exports (JSON) + the files as uploaded.
CREATE TABLE IF NOT EXISTS datapacks (
  id INTEGER PRIMARY KEY, mill_id INTEGER NOT NULL, month TEXT NOT NULL, data_json TEXT NOT NULL,
  created_at TEXT NOT NULL, UNIQUE (mill_id, month)
);
CREATE TABLE IF NOT EXISTS pack_files (
  id INTEGER PRIMARY KEY, pack_id INTEGER NOT NULL, kind TEXT NOT NULL, filename TEXT NOT NULL,
  stored_as TEXT NOT NULL, sha256 TEXT NOT NULL, rows INTEGER NOT NULL, uploaded_at TEXT NOT NULL
);
-- The mill's decisions on data issues: the audit trail the verifier reviews.
CREATE TABLE IF NOT EXISTS resolutions (
  id INTEGER PRIMARY KEY, pack_id INTEGER NOT NULL, key TEXT NOT NULL, action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL, at TEXT NOT NULL, UNIQUE (pack_id, key)
);
-- Cached monthly result (recomputed whenever data or decisions change).
CREATE TABLE IF NOT EXISTS months (
  id INTEGER PRIMARY KEY, mill_id INTEGER NOT NULL, month TEXT NOT NULL, pack_id INTEGER NOT NULL,
  hrc_t REAL, co2_t REAL, see REAL, ready INTEGER NOT NULL DEFAULT 0, open_issues INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL, UNIQUE (mill_id, month)
);
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, mill_id INTEGER NOT NULL, importer_id INTEGER NOT NULL,
  month_id INTEGER NOT NULL, cn_code TEXT NOT NULL, tonnes REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted', see REAL, verifier_note TEXT,
  meter_event_identifier TEXT, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY, stripe_id TEXT UNIQUE NOT NULL, type TEXT NOT NULL,
  summary TEXT, received_at TEXT NOT NULL
);
-- Where a mill's month-end data comes from (upload / odoo / tally / sap). config_json holds the credentials,
-- encrypted (src/lib/secrets.ts): never sent to the browser.
CREATE TABLE IF NOT EXISTS connections (
  mill_id INTEGER PRIMARY KEY, source TEXT NOT NULL, config_json TEXT NOT NULL DEFAULT '{}',
  connected_at TEXT NOT NULL, last_sync_month TEXT, last_sync_at TEXT,
  auto_sync INTEGER NOT NULL DEFAULT 1, sync_day INTEGER NOT NULL DEFAULT 5,
  needs_reconnect INTEGER NOT NULL DEFAULT 0, last_error TEXT
);
-- Automatic monthly pulls: the latest attempt per mill and month.
-- status: waiting_files | no_data | unreachable | auth_failed | error
CREATE TABLE IF NOT EXISTS sync_runs (
  mill_id INTEGER NOT NULL, month TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0, checked_at TEXT NOT NULL, PRIMARY KEY (mill_id, month)
);
-- People who log in. role: mill | verifier | importer | admin. A mill or importer user belongs to one company.
-- Passwords are bcrypt hashes (bcryptjs); sessions store only a SHA-256 of the cookie token.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL, mill_id INTEGER, importer_id INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);
-- Which mills each verifier reviews.
CREATE TABLE IF NOT EXISTS verifier_mills (user_id INTEGER NOT NULL, mill_id INTEGER NOT NULL, PRIMARY KEY (user_id, mill_id));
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
    d.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    const v = (d.prepare("SELECT value FROM settings WHERE key = 'schema_version'").get() as { value: string } | undefined)?.value;
    if (v !== SCHEMA_VERSION) {
      // v1 (manual monthly entry) -> v2 (data packs). Demo data is re-seeded by `npm run setup`.
      d.exec(`DROP TABLE IF EXISTS activity; DROP TABLE IF EXISTS evidence; DROP TABLE IF EXISTS shipments;
              DROP TABLE IF EXISTS importers; DROP TABLE IF EXISTS mills;`);
      d.exec(SCHEMA);
      d.prepare("INSERT INTO settings (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(SCHEMA_VERSION);
    } else {
      d.exec(SCHEMA);
    }
    // Columns added to connections after it was first created (CREATE TABLE IF NOT EXISTS won't add them).
    const cols = new Set((d.prepare("PRAGMA table_info(connections)").all() as { name: string }[]).map((c) => c.name));
    for (const [c, def] of [["auto_sync", "INTEGER NOT NULL DEFAULT 1"], ["sync_day", "INTEGER NOT NULL DEFAULT 5"],
      ["needs_reconnect", "INTEGER NOT NULL DEFAULT 0"], ["last_error", "TEXT"]]) {
      if (!cols.has(c)) d.exec(`ALTER TABLE connections ADD COLUMN ${c} ${def}`);
    }
    // Added later: who wrote the note on a decision ("mill", or "ai" / "ai_edited" for AI drafts the mill approved).
    const resCols = d.prepare("PRAGMA table_info(resolutions)").all() as { name: string }[];
    if (!resCols.some((c) => c.name === "note_source")) d.exec("ALTER TABLE resolutions ADD COLUMN note_source TEXT NOT NULL DEFAULT 'mill'");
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
