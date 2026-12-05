// A mill's data source: upload files by hand, or sync each month from its ERP (Odoo, Tally, SAP S/4HANA).
// The ERP supplies goods receipts, stock and production; lab certificates and gas-meter readings
// live in plant systems, so the mill adds those two files when it syncs a month.
import { z } from "zod";
import { db, log } from "../db";
import { detectKind, PackError } from "../datapack/parse";
import { excelToCsv, isExcel } from "../datapack/csv";
import { importPack, type IncomingFile } from "../datapack/store";
import { failureOf, lastEndedMonths, toPackFiles, type ErpExtract, type ErpItem } from "./common";
import { decrypt, encrypt, isEncrypted } from "../secrets";
import { fetchOdooMonth, pingOdoo } from "./odoo";
import { discoverTallyItems, EXAMPLE_TALLY_ITEMS, fetchTallyMonth, itemMapText, parseItemMap } from "./tally";
import crypto from "node:crypto";
import { discoverSapItems, EXAMPLE_SAP_ITEMS, fetchSapMonth, pingSap, sapAuthorizeUrl, sapToken, type SapConfig } from "./sap";

export type Source = "upload" | "odoo" | "tally" | "sap";
const NAME: Record<Source, string> = { upload: "file upload", odoo: "Odoo", tally: "Tally", sap: "SAP" };
interface OdooStored { url: string; database: string; apiKey: string }
interface TallyStored { url: string; company: string; items: Record<string, string> }
interface Row {
  mill_id: number; source: Source; config_json: string; connected_at: string; last_sync_month: string | null; last_sync_at: string | null;
  auto_sync: number; sync_day: number; needs_reconnect: number; last_error: string | null;
}
export type RunStatus = "waiting_files" | "no_data" | "unreachable" | "auth_failed" | "error";
interface RunRow { month: string; status: RunStatus; detail: string; attempts: number; checked_at: string }

// shortcut: the server calls whatever URL the mill enters; restrict to public hosts before hosting this for many mills.
const Url = z.string().trim().regex(/^https?:\/\/[^\s/]+/i, "Enter the full address, starting with http:// or https://").transform((u) => u.replace(/\/+$/, ""));
export const ConnectionInput = z.discriminatedUnion("source", [
  z.object({ source: z.literal("upload") }),
  z.object({ source: z.literal("odoo"), url: Url, database: z.string().trim().min(1, "Enter the Odoo database name"), apiKey: z.string().trim().default("") }),
  z.object({ source: z.literal("tally"), url: Url, company: z.string().trim().min(1, "Enter the company name exactly as Tally shows it"), items: z.string() }),
  z.object({
    source: z.literal("sap"), url: Url, plant: z.string().trim().default(""), items: z.string(),
    authType: z.enum(["user", "apikey"]), user: z.string().trim().default(""), secret: z.string().trim().default(""),
  }),
]);
export type ConnectionInput = z.infer<typeof ConnectionInput>;

export class ConnectionError extends Error {}

/** The mill's connection with credentials decrypted. A row saved before encryption is encrypted on first read. */
function row(millId: number): Row | undefined {
  const r = db().prepare("SELECT * FROM connections WHERE mill_id = ?").get(millId) as Row | undefined;
  if (!r) return r;
  if (!isEncrypted(r.config_json)) db().prepare("UPDATE connections SET config_json = ? WHERE mill_id = ?").run(encrypt(r.config_json), millId);
  return { ...r, config_json: decrypt(r.config_json) };
}
export const isImported = (millId: number, month: string) =>
  Boolean(db().prepare("SELECT 1 FROM datapacks WHERE mill_id = ? AND month = ?").get(millId, month));
/** Days after the sync day when a month that still isn't in counts as late. */
export const LATE_AFTER_DAYS = 5;

/** What the browser may see: everything except the API key (only its last 4 characters). */
export function connectionView(millId: number, now = new Date()) {
  const r = row(millId);
  const cfg = JSON.parse(r?.config_json ?? "{}");
  return {
    source: (r?.source ?? "upload") as Source,
    connectedAt: r?.connected_at ?? null,
    lastSyncMonth: r?.last_sync_month ?? null,
    lastSyncAt: r?.last_sync_at ?? null,
    odoo: r?.source === "odoo" ? { url: cfg.url, database: cfg.database, keyHint: `…${String(cfg.apiKey).slice(-4)}` } : null,
    tally: r?.source === "tally" ? { url: cfg.url, company: cfg.company, items: itemMapText(cfg.items) } : null,
    sap: r?.source === "sap" ? {
      url: cfg.url, plant: cfg.plant, items: itemMapText(cfg.items),
      authType: "apiKey" in cfg.auth ? "apikey" : "oauth" in cfg.auth ? "oauth" : "user",
      user: cfg.auth.user ?? cfg.auth.oauth?.clientId ?? "",
      secretHint: `…${String(cfg.auth.apiKey ?? cfg.auth.password ?? cfg.auth.oauth?.clientSecret).slice(-4)}`,
    } : null,
    exampleTallyItems: itemMapText(EXAMPLE_TALLY_ITEMS),
    exampleSapItems: itemMapText(EXAMPLE_SAP_ITEMS),
    sync: r && r.source !== "upload" ? syncView(millId, r, now) : null,
  };
}

/** Automatic sync status for the Mill screen: settings, reconnect state and months not imported yet. */
function syncView(millId: number, r: Row, now: Date) {
  const lm = lastMonth(now);
  const day = now.getUTCDate();
  const runs = (db().prepare("SELECT month, status, detail, attempts, checked_at FROM sync_runs WHERE mill_id = ? ORDER BY month DESC LIMIT 12").all(millId) as RunRow[])
    .filter((x) => !isImported(millId, x.month))
    .map((x) => ({ ...x, late: x.status !== "waiting_files" && x.month === lm && day >= r.sync_day + LATE_AFTER_DAYS }));
  const lmImported = isImported(millId, lm);
  return {
    autoSync: Boolean(r.auto_sync), syncDay: r.sync_day, needsReconnect: Boolean(r.needs_reconnect), lastError: r.last_error,
    lastMonth: lm, lastMonthImported: lmImported,
    // Next automatic pull: this month's sync day, while last month is still missing and not pulled yet.
    nextRun: r.auto_sync && !lmImported && !runs.some((x) => x.month === lm) ? `${now.toISOString().slice(0, 8)}${String(r.sync_day).padStart(2, "0")}` : null,
    runs,
  };
}

export function setAutoSync(millId: number, autoSync: boolean, syncDay: number) {
  db().prepare("UPDATE connections SET auto_sync = ?, sync_day = ? WHERE mill_id = ?").run(autoSync ? 1 : 0, syncDay, millId);
  log("mill", autoSync ? `Automatic sync on: day ${syncDay} of each month` : "Automatic sync off");
}

function markReconnect(millId: number, message: string) {
  db().prepare("UPDATE connections SET needs_reconnect = 1, last_error = ? WHERE mill_id = ?").run(message, millId);
}
const clearReconnect = (millId: number) =>
  db().prepare("UPDATE connections SET needs_reconnect = 0, last_error = NULL WHERE mill_id = ?").run(millId);

function fetchMonth(r: Row, month: string): Promise<ErpExtract> {
  const cfg = JSON.parse(r.config_json);
  if (r.source !== "sap") return r.source === "odoo" ? fetchOdooMonth(cfg as OdooStored, month) : fetchTallyMonth(cfg as TallyStored, month);
  const sap = cfg as SapConfig;
  // SAP renews OAuth tokens while reading: keep the new ones (encrypted) for the next sync.
  sap.onTokens = () => db().prepare("UPDATE connections SET config_json = ? WHERE mill_id = ?").run(encrypt(JSON.stringify(sap)), r.mill_id);
  return fetchSapMonth(sap, month);
}

async function describeSap(sap: SapConfig): Promise<string> {
  await pingSap(sap).catch((err: Error) => { throw new ConnectionError(err.message); });
  const month = lastMonth();
  const x = await fetchSapMonth(sap, month).catch((err: Error) => { throw new ConnectionError(err.message); });
  return `Connected to SAP${sap.plant ? ` (plant ${sap.plant})` : ""}. Goods movements and physical inventory are readable. ` +
    `${month}: ${x.receipts.length} goods receipts and ${x.production.length} production days for your materials` +
    (x.skipped.length ? `; ${x.skipped.length} line(s) for other materials ignored` : "") + ".";
}

// ---- "Sign in with SAP" (OAuth 2.0 authorization code): the mill approves read access on its own SAP login page.
/** Where SAP sends the mill back; the SAP admin registers this address with the OAuth client. */
export const sapRedirectUri = (req: Request) => `${process.env.APP_URL ?? new URL(req.url).origin}/api/connection/sap/callback`;
export const SapSignIn = z.object({
  url: Url, plant: z.string().trim().default(""), items: z.string(),
  clientId: z.string().trim().min(1, "Enter the OAuth client ID your SAP admin created"), clientSecret: z.string().trim().default(""),
});
interface Pending { input: z.infer<typeof SapSignIn> & { clientSecret: string }; items: Record<string, string>; expires: number }
// shortcut: pending sign-ins live in this server's memory; keep them in the database once the app runs on several servers.
const pending = ((globalThis as unknown as { __clSapSignIn?: Map<string, Pending> }).__clSapSignIn ??= new Map());

/** Step 1: check the form, remember it under a one-time state, return SAP's login and approval page. */
export function startSapSignIn(millId: number, input: z.infer<typeof SapSignIn>, redirectUri: string): string {
  let items: Record<string, string>;
  try { items = parseItemMap(input.items); } catch (err) { throw new ConnectionError((err as Error).message); }
  const prev = row(millId);
  const prevAuth = prev?.source === "sap" ? (JSON.parse(prev.config_json) as SapConfig).auth : null;
  const saved = prevAuth && "oauth" in prevAuth && prevAuth.oauth.clientId === input.clientId ? prevAuth.oauth.clientSecret : "";
  const clientSecret = input.clientSecret || saved;
  if (!clientSecret) throw new ConnectionError("Enter the OAuth client secret your SAP admin created");
  const now = Date.now();
  for (const [k, p] of pending) if (p.expires < now) pending.delete(k);
  const state = crypto.randomBytes(24).toString("base64url");
  pending.set(state, { input: { ...input, clientSecret }, items, expires: now + 10 * 60 * 1000 });
  return sapAuthorizeUrl(input.url, input.clientId, redirectUri, state);
}

/** Step 2 (SAP sent the mill back): check the state, swap the code for tokens, test the connection, save it. */
export async function finishSapSignIn(millId: number, state: string, code: string, redirectUri: string): Promise<string> {
  const p = pending.get(state);
  pending.delete(state); // one use only
  if (!p || p.expires < Date.now()) throw new ConnectionError("This SAP sign-in expired or was already used. Start Sign in with SAP again.");
  const { url, plant, clientId, clientSecret } = p.input;
  const t = await sapToken(url, clientId, clientSecret, { grant_type: "authorization_code", code, redirect_uri: redirectUri })
    .catch((err: Error) => { throw new ConnectionError(err.message); });
  if (!t.refreshToken) throw new ConnectionError("SAP did not return a refresh token, so it can't sync monthly. Ask your SAP admin to allow refresh tokens for this OAuth client.");
  const sap: SapConfig = { url, plant, items: p.items, auth: { oauth: { clientId, clientSecret, ...t, refreshToken: t.refreshToken } } };
  const message = await describeSap(sap);
  store(millId, "sap", sap, url);
  return message;
}

/** Save a tested connection. A working connection clears "Reconnect" and old pull results (another ERP or login). */
function store(millId: number, source: Source, config: object, url?: string) {
  db().prepare(`INSERT INTO connections (mill_id, source, config_json, connected_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(mill_id) DO UPDATE SET source = excluded.source, config_json = excluded.config_json,
                connected_at = excluded.connected_at, needs_reconnect = 0, last_error = NULL`)
    .run(millId, source, encrypt(JSON.stringify(config)), new Date().toISOString());
  db().prepare("DELETE FROM sync_runs WHERE mill_id = ?").run(millId);
  log("mill", source === "upload" ? "Data source: manual upload" : `Data source connected: ${NAME[source]} (${url})`);
}

/** Pull one month from the connected ERP without importing it (automatic sync, or "Check now"), and record the result. */
export async function pullMonth(millId: number, month: string): Promise<{ month: string; status: RunStatus; detail: string }> {
  const r = row(millId);
  if (!r || r.source === "upload") throw new ConnectionError("Connect Odoo, Tally or SAP first");
  const name = NAME[r.source];
  let status: RunStatus;
  let detail: string;
  try {
    const x = await fetchMonth(r, month);
    clearReconnect(millId);
    if (!x.production.length) {
      status = "no_data";
      detail = `${name} has no production recorded for ${month} yet`;
    } else {
      status = "waiting_files";
      detail = `${x.receipts.length} goods receipts, ${x.stocks.length} stock counts, ${x.production.length} production days`;
    }
  } catch (err) {
    const kind = failureOf(err);
    status = kind === "auth" ? "auth_failed" : kind === "unreachable" ? "unreachable" : "error";
    detail = (err as Error).message;
    if (kind === "auth") markReconnect(millId, detail);
  }
  db().prepare(`INSERT INTO sync_runs (mill_id, month, status, detail, attempts, checked_at) VALUES (?, ?, ?, ?, 1, ?)
                ON CONFLICT(mill_id, month) DO UPDATE SET status = excluded.status, detail = excluded.detail,
                attempts = sync_runs.attempts + 1, checked_at = excluded.checked_at`)
    .run(millId, month, status, detail, new Date().toISOString());
  log("sync", `${month} from ${name}: ${status.replace("_", " ")} (${detail})`);
  return { month, status, detail };
}

export function lastMonth(now = new Date()): string {
  const d = new Date(now);
  d.setUTCDate(0); // last day of the previous month
  return d.toISOString().slice(0, 7);
}

/** SAP address + sign-in from the form. A blank password/key keeps the saved one, if the address and user are unchanged. */
function sapAccess(millId: number, input: Extract<ConnectionInput, { source: "sap" }>): Omit<SapConfig, "items"> {
  if (input.authType === "user" && !input.user) throw new ConnectionError("Enter the SAP communication user");
  const prev = row(millId);
  const prevCfg = prev?.source === "sap" ? (JSON.parse(prev.config_json) as SapConfig) : null;
  const prevAuth = prevCfg?.auth as { apiKey?: string; user?: string; password?: string } | undefined;
  const same = prevCfg?.url === input.url && (input.authType === "apikey" ? Boolean(prevAuth?.apiKey) : prevAuth?.user === input.user);
  const secret = input.secret || (same ? (input.authType === "apikey" ? prevAuth?.apiKey : prevAuth?.password) ?? "" : "");
  if (!secret) throw new ConnectionError(input.authType === "apikey" ? "Paste the API key" : "Enter the communication user's password");
  return { url: input.url, plant: input.plant, auth: input.authType === "apikey" ? { apiKey: secret } : { user: input.user, password: secret } };
}

/** Items the saved SAP connection used (for "Sign in with SAP", whose tokens never pass through the form).
 *  Renewed OAuth tokens are kept, exactly as the monthly sync keeps them. */
export async function discoverSavedSapItems(millId: number): Promise<{ source: "SAP"; from: string; to: string; items: ErpItem[] }> {
  const r = row(millId);
  if (!r || r.source !== "sap") throw new ConnectionError("Sign in with SAP first; then the mapping can be suggested from your SAP data");
  const sap = JSON.parse(r.config_json) as SapConfig;
  sap.onTokens = () => db().prepare("UPDATE connections SET config_json = ? WHERE mill_id = ?").run(encrypt(JSON.stringify(sap)), r.mill_id);
  const { from, to } = lastEndedMonths(6);
  try {
    return { source: "SAP", from, to, items: await discoverSapItems(sap, from, to) };
  } catch (err) {
    throw new ConnectionError((err as Error).message);
  }
}

/** Items the ERP actually used in the last six closed months, for the AI mapping suggestion. Nothing is saved. */
export async function discoverItems(millId: number, input: ConnectionInput): Promise<{ source: "Tally" | "SAP"; from: string; to: string; items: ErpItem[] }> {
  const { from, to } = lastEndedMonths(6);
  try {
    if (input.source === "tally") return { source: "Tally", from, to, items: await discoverTallyItems({ url: input.url, company: input.company }, from, to) };
    if (input.source === "sap") return { source: "SAP", from, to, items: await discoverSapItems(sapAccess(millId, input), from, to) };
  } catch (err) {
    if (err instanceof ConnectionError) throw err;
    throw new ConnectionError((err as Error).message);
  }
  throw new ConnectionError("Item suggestions are for Tally and SAP (Odoo uses each product's Internal Reference)");
}

/** Test the connection first; save it only if it works. Returns a message for the mill. */
export async function saveConnection(millId: number, input: ConnectionInput): Promise<string> {
  let config: OdooStored | TallyStored | SapConfig | Record<string, never> = {};
  let message: string;
  if (input.source === "upload") {
    message = "Saved: you upload the month-end exports yourself.";
  } else if (input.source === "odoo") {
    const prev = row(millId);
    const prevCfg = prev?.source === "odoo" ? (JSON.parse(prev.config_json) as OdooStored) : null;
    const apiKey = input.apiKey || (prevCfg?.url === input.url && prevCfg.database === input.database ? prevCfg.apiKey : "");
    if (!apiKey) throw new ConnectionError("Paste the API key you created in Odoo");
    config = { url: input.url, database: input.database, apiKey };
    const found = await pingOdoo(config).catch((err: Error) => { throw new ConnectionError(err.message); });
    message = found.length
      ? `Connected to Odoo. Found ${found.length} of your materials by Internal Reference (${found.join(", ")}).`
      : "Connected to Odoo, but no product has one of our material codes as Internal Reference yet (e.g. COKCOAL). Set those in Odoo before syncing.";
  } else if (input.source === "sap") {
    let items: Record<string, string>;
    try { items = parseItemMap(input.items); } catch (err) { throw new ConnectionError((err as Error).message); }
    const sap: SapConfig = { ...sapAccess(millId, input), items };
    config = sap;
    message = await describeSap(sap);
  } else {
    let items: Record<string, string>;
    try { items = parseItemMap(input.items); } catch (err) { throw new ConnectionError((err as Error).message); }
    config = { url: input.url, company: input.company, items };
    const month = lastMonth();
    const x = await fetchTallyMonth(config, month).catch((err: Error) => { throw new ConnectionError(err.message); });
    const unmapped = [...new Set(x.skipped.map((s) => s.split(": ").slice(1).join(": ")))];
    message = `Connected to Tally (${input.company}). ${month}: ${x.receipts.length} receipt lines for your materials` +
      (unmapped.length ? `; not mapped, so ignored: ${unmapped.slice(0, 5).join(", ")}${unmapped.length > 5 ? "…" : ""}` : "") + ".";
  }
  store(millId, input.source, config, "url" in input ? input.url : undefined);
  return message;
}

/** Pull one month from the connected ERP, add the plant files, and import it like an upload. */
export async function syncMonth(millId: number, month: string, plantFiles: IncomingFile[]) {
  const r = row(millId);
  if (!r || r.source === "upload") throw new ConnectionError("Connect Odoo, Tally or SAP first");
  if (!/^\d{4}-\d{2}$/.test(month) || month > lastMonth()) throw new ConnectionError("Choose a month that has ended");
  for (const f of plantFiles) {
    let text: string;
    try { text = isExcel(f.filename) ? excelToCsv(f.content) : f.content.toString("utf8"); } catch { throw new ConnectionError(`Could not open ${f.filename}`); }
    const kind = detectKind(text);
    if (kind !== "lab_certificates" && kind !== "gas_meter_daily") {
      throw new ConnectionError(`${f.filename}: add only the lab certificates and gas-meter exports; the rest comes from ${NAME[r.source]}`);
    }
  }
  const name = NAME[r.source];
  const x = await fetchMonth(r, month).catch((err: Error) => {
    if (failureOf(err) === "auth") markReconnect(millId, err.message);
    throw new ConnectionError(err.message);
  });
  clearReconnect(millId);
  if (!x.production.length) throw new ConnectionError(`${name} has no production recorded for ${month}`);
  try {
    const out = importPack(millId, [...toPackFiles(x, month), ...plantFiles], `mill (sync from ${name})`);
    db().prepare("UPDATE connections SET last_sync_month = ?, last_sync_at = ? WHERE mill_id = ?").run(month, new Date().toISOString(), millId);
    db().prepare("DELETE FROM sync_runs WHERE mill_id = ? AND month = ?").run(millId, month);
    log("mill", `${month} synced from ${name}: ${x.receipts.length} receipt lines, ${x.stocks.length} stock counts, ${x.production.length} production days; ${x.skipped.length} non-production line(s) left out`);
    return { ...out, pulled: { receipts: x.receipts.length, stocks: x.stocks.length, days: x.production.length, skipped: x.skipped.length } };
  } catch (err) {
    if (err instanceof PackError) throw new ConnectionError(err.message);
    throw err;
  }
}
