// A mill's data source: upload files by hand, or sync each month from its ERP (Odoo, Tally, SAP S/4HANA).
// The ERP supplies goods receipts, stock and production; lab certificates and gas-meter readings
// live in plant systems, so the mill adds those two files when it syncs a month.
import { z } from "zod";
import { db, log } from "../db";
import { detectKind, PackError } from "../datapack/parse";
import { excelToCsv, isExcel } from "../datapack/csv";
import { importPack, type IncomingFile } from "../datapack/store";
import { lastEndedMonths, toPackFiles, type ErpExtract, type ErpItem } from "./common";
import { fetchOdooMonth, pingOdoo } from "./odoo";
import { discoverTallyItems, EXAMPLE_TALLY_ITEMS, fetchTallyMonth, itemMapText, parseItemMap } from "./tally";
import { discoverSapItems, EXAMPLE_SAP_ITEMS, fetchSapMonth, pingSap, type SapConfig } from "./sap";

export type Source = "upload" | "odoo" | "tally" | "sap";
const NAME: Record<Source, string> = { upload: "file upload", odoo: "Odoo", tally: "Tally", sap: "SAP" };
interface OdooStored { url: string; database: string; apiKey: string }
interface TallyStored { url: string; company: string; items: Record<string, string> }
interface Row { mill_id: number; source: Source; config_json: string; connected_at: string; last_sync_month: string | null; last_sync_at: string | null }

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

const row = (millId: number) => db().prepare("SELECT * FROM connections WHERE mill_id = ?").get(millId) as Row | undefined;

/** What the browser may see: everything except the API key (only its last 4 characters). */
export function connectionView(millId: number) {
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
      url: cfg.url, plant: cfg.plant, items: itemMapText(cfg.items), authType: "apiKey" in cfg.auth ? "apikey" : "user",
      user: cfg.auth.user ?? "", secretHint: `…${String(cfg.auth.apiKey ?? cfg.auth.password).slice(-4)}`,
    } : null,
    exampleTallyItems: itemMapText(EXAMPLE_TALLY_ITEMS),
    exampleSapItems: itemMapText(EXAMPLE_SAP_ITEMS),
  };
}

function lastMonth(): string {
  const d = new Date();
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
    await pingSap(sap).catch((err: Error) => { throw new ConnectionError(err.message); });
    const month = lastMonth();
    const x = await fetchSapMonth(sap, month).catch((err: Error) => { throw new ConnectionError(err.message); });
    message = `Connected to SAP${input.plant ? ` (plant ${input.plant})` : ""}. Goods movements and physical inventory are readable. ` +
      `${month}: ${x.receipts.length} goods receipts and ${x.production.length} production days for your materials` +
      (x.skipped.length ? `; ${x.skipped.length} line(s) for other materials ignored` : "") + ".";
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
  db().prepare(`INSERT INTO connections (mill_id, source, config_json, connected_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(mill_id) DO UPDATE SET source = excluded.source, config_json = excluded.config_json, connected_at = excluded.connected_at`)
    .run(millId, input.source, JSON.stringify(config), new Date().toISOString());
  log("mill", input.source === "upload" ? "Data source: manual upload" : `Data source connected: ${NAME[input.source]} (${input.url})`);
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
  const cfg = JSON.parse(r.config_json);
  const name = NAME[r.source];
  const x: ErpExtract = await (r.source === "odoo" ? fetchOdooMonth(cfg as OdooStored, month)
    : r.source === "sap" ? fetchSapMonth(cfg as SapConfig, month) : fetchTallyMonth(cfg as TallyStored, month))
    .catch((err: Error) => { throw new ConnectionError(err.message); });
  if (!x.production.length) throw new ConnectionError(`${name} has no production recorded for ${month}`);
  try {
    const out = importPack(millId, [...toPackFiles(x, month), ...plantFiles], `mill (sync from ${name})`);
    db().prepare("UPDATE connections SET last_sync_month = ?, last_sync_at = ? WHERE mill_id = ?").run(month, new Date().toISOString(), millId);
    log("mill", `${month} synced from ${name}: ${x.receipts.length} receipt lines, ${x.stocks.length} stock counts, ${x.production.length} production days; ${x.skipped.length} non-production line(s) left out`);
    return { ...out, pulled: { receipts: x.receipts.length, stocks: x.stocks.length, days: x.production.length, skipped: x.skipped.length } };
  } catch (err) {
    if (err instanceof PackError) throw new ConnectionError(err.message);
    throw err;
  }
}
