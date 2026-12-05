// SAP S/4HANA connector: reads one month from the standard OData v2 APIs.
//   API_MATERIAL_DOCUMENT_SRV       goods movements (header + items)
//   API_PHYSICAL_INVENTORY_DOC_SRV  stockyard counts (physical inventory)
//   API_BUSINESS_PARTNER            supplier names (optional: falls back to supplier numbers)
// Real S/4HANA: "Sign in with SAP" (OAuth 2.0, the mill approves read access on its own SAP login page) or a
// communication user (basic auth). SAP API sandbox (api.sap.com): an API key.
// Movement types used: 101 + supplier = goods receipt, 101 + production order = production receipt,
// 601 = delivery (coal tar sold). Cancelled postings (original and reversal) are dropped.
import { addProduction, ItemCollector, monthRange, normUom, STOCKED, type ErpExtract, type ErpItem, type ErpProductionDay, ErpError, failureOf, ERP_TIMEOUT_MS } from "./common";

export interface SapConfig {
  /** Up to .../sap/opu/odata/sap, e.g. https://my000000-api.s4hana.cloud.sap/sap/opu/odata/sap */
  url: string;
  auth: { apiKey: string } | { user: string; password: string } | { oauth: SapOAuth };
  /** Only this plant's movements (empty = all plants). */
  plant: string;
  /** SAP material number -> our material code. */
  items: Record<string, string>;
  /** Called when the OAuth tokens were renewed, so the new ones can be saved. */
  onTokens?: (oauth: SapOAuth) => void;
}

/** OAuth 2.0 client registered by the mill's SAP admin, plus the tokens from the mill's approval. */
export interface SapOAuth { clientId: string; clientSecret: string; refreshToken: string; accessToken?: string; expiresAt?: number }

/** Read access to the three APIs the connector uses (SAP names OData scopes <service>_0001). */
export const SAP_SCOPES = "API_MATERIAL_DOCUMENT_SRV_0001 API_PHYSICAL_INVENTORY_DOC_SRV_0001 API_BUSINESS_PARTNER_0001";
const oauthBase = (url: string) => `${new URL(url).origin}/sap/bc/sec/oauth2`;

/** SAP's OAuth 2.0 login and approval page for this mill's system. */
export function sapAuthorizeUrl(url: string, clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, scope: SAP_SCOPES, state });
  return `${oauthBase(url)}/authorize?${q}`;
}

/** Token endpoint: exchange the approval code, or renew with the refresh token. */
export async function sapToken(url: string, clientId: string, clientSecret: string, body: Record<string, string>) {
  const res = await fetch(`${oauthBase(url)}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(ERP_TIMEOUT_MS),
  }).catch(() => { throw new ErpError(`Cannot reach SAP at ${new URL(url).origin}`, "unreachable"); });
  if (res.status === 400 || res.status === 401) {
    throw new ErpError("SAP refused the sign-in (the approval was revoked or has expired, or the OAuth client changed). Sign in with SAP again.", "auth");
  }
  if (!res.ok) throw new ErpError(`SAP OAuth: HTTP ${res.status}`, "other");
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
}

/** Example mapping (the demo mill's SAP material numbers), shown pre-filled in the SAP setup form. */
export const EXAMPLE_SAP_ITEMS: Record<string, string> = {
  "100000101": "COKCOAL", "100000102": "PCICOAL", "100000103": "COKEPUR", "100000104": "LIMEST", "100000105": "DOLO",
  "100000106": "SCRAP", "100000107": "IRONORE", "100000108": "NATGAS",
  "200000001": "HOTMETAL", "200000002": "CRUDE", "200000003": "HRC", "200000004": "TAR",
};

type Row = Record<string, unknown>;
const PAGE = 500;

async function headers(cfg: SapConfig): Promise<Record<string, string>> {
  const h: Record<string, string> = { Accept: "application/json" };
  if ("apiKey" in cfg.auth) h.APIKey = cfg.auth.apiKey;
  else if ("oauth" in cfg.auth) {
    const o = cfg.auth.oauth;
    if (!o.accessToken || (o.expiresAt ?? 0) < Date.now() + 60_000) { // renew a minute before it expires
      const t = await sapToken(cfg.url, o.clientId, o.clientSecret, { grant_type: "refresh_token", refresh_token: o.refreshToken });
      Object.assign(o, { accessToken: t.accessToken, refreshToken: t.refreshToken ?? o.refreshToken, expiresAt: t.expiresAt });
      cfg.onTokens?.(o);
    }
    h.Authorization = `Bearer ${o.accessToken}`;
  } else h.Authorization = `Basic ${Buffer.from(`${cfg.auth.user}:${cfg.auth.password}`).toString("base64")}`;
  return h;
}

async function getAll(cfg: SapConfig, path: string, params: Record<string, string>, limit = Infinity): Promise<Row[]> {
  const out: Row[] = [];
  const page = Math.min(PAGE, limit);
  for (let skip = 0; ; skip += page) {
    const q = new URLSearchParams({ ...params, $format: "json", $top: String(page), $skip: String(skip) });
    const url = `${cfg.url}/${path}?${q}`;
    const res = await fetch(url, { headers: await headers(cfg), signal: AbortSignal.timeout(ERP_TIMEOUT_MS) }).catch(() => { throw new ErpError(`Cannot reach SAP at ${cfg.url}`, "unreachable"); });
    if (res.status === 401 || res.status === 403) throw new ErpError("SAP refused the login (check the communication user or API key and its authorisations)", "auth");
    if (res.status === 404) throw new ErpError(`No ${path.split("/")[0]} at ${cfg.url}. Is the API activated (communication arrangement)?`, "auth");
    if (!res.ok) throw new Error(`SAP ${path.split("/")[0]}: HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`.trim());
    const rows = ((await res.json()) as { d?: { results?: Row[] } }).d?.results ?? [];
    out.push(...rows);
    if (rows.length < page || out.length >= limit) return out;
  }
}

const str = (v: unknown) => (v == null ? "" : String(v).trim());
/** OData v2 "/Date(1474416000000)/" -> "2016-09-21". */
export function sapDate(v: unknown): string {
  const ms = /\/Date\((-?\d+)/.exec(str(v))?.[1];
  return ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "";
}
const odataDate = (d: string) => `datetime'${d}T00:00:00'`;
const unitOf = (r: Row, iso: string, sap: string) => normUom(str(r[iso]) || str(r[sap]));
const tonnes = (qty: number, uom: string) => (uom === "KG" ? qty / 1000 : qty);

export async function pingSap(cfg: SapConfig): Promise<number> {
  const rows = await getAll(cfg, "API_MATERIAL_DOCUMENT_SRV/A_MaterialDocumentHeader", { $select: "MaterialDocument" }, 1);
  await getAll(cfg, "API_PHYSICAL_INVENTORY_DOC_SRV/A_PhysInventoryDocItem", { $select: "PhysicalInventoryDocument" }, 1).catch((err: Error) => {
    throw new ErpError(`Goods movements are readable, but physical inventory is not: ${err.message}`, failureOf(err));
  });
  return rows.length;
}

/** Supplier number -> name. Returns what it can; a user without access to business partners keeps the numbers. */
async function supplierNames(cfg: SapConfig, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 20) {
    const filter = ids.slice(i, i + 20).map((id) => `Supplier eq '${id.replace(/'/g, "''")}'`).join(" or ");
    const rows = await getAll(cfg, "API_BUSINESS_PARTNER/A_Supplier", { $filter: filter, $select: "Supplier,SupplierName" }).catch(() => [] as Row[]);
    for (const r of rows) if (str(r.SupplierName)) out.set(str(r.Supplier), str(r.SupplierName));
  }
  return out;
}

/** Stock counted on one date, per material, in tonnes. Only valid count lines: counted, not deleted,
 *  not replaced by a recount. Several batches / storage locations of one material add up. */
export function countedOn(counts: Row[], cfg: Pick<SapConfig, "plant" | "items">, date: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of counts) {
    if (cfg.plant && str(c.Plant) !== cfg.plant) continue;
    if (c.PhysicalInventoryItemIsCounted !== true || c.PhysInvtryItemIsDeleted === true || c.PhysInvtryItemIsRecounted === true) continue;
    if (sapDate(c.PhysicalInventoryLastCountDate) !== date) continue;
    const material = cfg.items[str(c.Material)];
    if (!material) continue;
    out.set(material, (out.get(material) ?? 0) + tonnes(Number(str(c.Quantity)), normUom(str(c.MaterialBaseUnit))));
  }
  return out;
}

/** Material number -> English description from the Product Master API (API_PRODUCT_SRV). Optional: empty if not exposed. */
async function productDescriptions(cfg: SapConfig, materials: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < materials.length; i += 20) {
    const ids = materials.slice(i, i + 20).map((m) => `Product eq '${m.replace(/'/g, "''")}'`).join(" or ");
    const rows = await getAll(cfg, "API_PRODUCT_SRV/A_ProductDescription", { $filter: `(${ids}) and Language eq 'EN'`, $select: "Product,ProductDescription" })
      .catch(() => [] as Row[]);
    for (const r of rows) if (str(r.ProductDescription)) out.set(str(r.Product), str(r.ProductDescription));
  }
  return out;
}

function sapSeenIn(i: Row): string {
  const mvt = str(i.GoodsMovementType);
  if (mvt === "101" && str(i.ManufacturingOrder)) return "produced";
  if (mvt === "101" && str(i.Supplier)) return "received from supplier";
  if (mvt === "601") return "delivered to customer";
  if (mvt === "261") return "consumed by production order";
  return `movement type ${mvt}`;
}

/** Every material moved in the window (cancelled postings left out), with description, units and movement kinds. */
export async function discoverSapItems(cfg: Omit<SapConfig, "items">, from: string, to: string): Promise<ErpItem[]> {
  const full: SapConfig = { ...cfg, items: {} };
  const docs = await getAll(full, "API_MATERIAL_DOCUMENT_SRV/A_MaterialDocumentHeader", {
    $filter: `PostingDate ge ${odataDate(from)} and PostingDate le ${odataDate(to)}`,
    $expand: "to_MaterialDocumentItem",
  });
  const items = new ItemCollector();
  const text = new Map<string, string>();
  for (const h of docs) {
    for (const i of ((h.to_MaterialDocumentItem as { results?: Row[] } | undefined)?.results ?? [])) {
      if (cfg.plant && str(i.Plant) !== cfg.plant) continue;
      if (i.GoodsMovementIsCancelled === true || str(i.ReversedMaterialDocument)) continue;
      const material = str(i.Material);
      if (str(i.MaterialDocumentItemText) && !text.has(material)) text.set(material, str(i.MaterialDocumentItemText));
      items.add(material, "", str(i.EntryUnitISOCode) || str(i.EntryUnit), sapSeenIn(i), str(i.Supplier) || str(i.Customer));
    }
  }
  const list = items.list();
  const names = await productDescriptions(full, list.map((i) => i.key));
  for (const it of list) it.label = names.get(it.key) ?? text.get(it.key) ?? "(no description in SAP)";
  return list;
}

export async function fetchSapMonth(cfg: SapConfig, month: string): Promise<ErpExtract> {
  const { start, end, prevEnd } = monthRange(month);
  const docs = await getAll(cfg, "API_MATERIAL_DOCUMENT_SRV/A_MaterialDocumentHeader", {
    $filter: `PostingDate ge ${odataDate(start)} and PostingDate le ${odataDate(end)}`,
    $expand: "to_MaterialDocumentItem",
  });
  const counts = await getAll(cfg, "API_PHYSICAL_INVENTORY_DOC_SRV/A_PhysInventoryDocItem", {
    $filter: `PhysicalInventoryLastCountDate eq ${odataDate(prevEnd)} or PhysicalInventoryLastCountDate eq ${odataDate(end)}`,
  });

  const skipped: string[] = [];
  const receipts: ErpExtract["receipts"] = [];
  const days = new Map<string, ErpProductionDay>();
  const FIELD = { HOTMETAL: "hot_metal_t", CRUDE: "crude_steel_t", HRC: "hrc_t" } as const;
  const plantOk = (r: Row) => !cfg.plant || str(r.Plant) === cfg.plant;

  for (const h of docs) {
    const date = sapDate(h.PostingDate);
    const ticket = str(h.ReferenceDocument); // weighbridge ticket / delivery note number keyed in MIGO
    const items = ((h.to_MaterialDocumentItem as { results?: Row[] } | undefined)?.results ?? []);
    for (const i of items) {
      if (!plantOk(i)) continue;
      // A cancelled posting and its reversal cancel out: drop both.
      if (i.GoodsMovementIsCancelled === true || str(i.ReversedMaterialDocument)) continue;
      const mvt = str(i.GoodsMovementType);
      const isReceipt = mvt === "101" && !str(i.ManufacturingOrder) && Boolean(str(i.Supplier));
      const isOutput = mvt === "101" && Boolean(str(i.ManufacturingOrder));
      if (!isReceipt && !isOutput && mvt !== "601") continue; // consumption, transfers etc. are not needed
      const no = `${str(i.MaterialDocument)}/${str(i.MaterialDocumentItem)}`;
      const material = cfg.items[str(i.Material)];
      if (!material) { skipped.push(`${no} (${mvt}): material ${str(i.Material)}`); continue; }
      const uom = unitOf(i, "EntryUnitISOCode", "EntryUnit");
      const qty = Number(str(i.QuantityInEntryUnit));
      if (isReceipt) {
        receipts.push({
          gr_no: no, date, material, desc: str(i.MaterialDocumentItemText) || str(i.Material), vendor: str(i.Supplier),
          // Not weighed = no weighbridge ticket on the receipt (gas is metered), same rule as Odoo and Tally.
          qty: qty > 0 && (uom === "NM3" || Boolean(ticket)) ? qty : null,
          uom, lot: str(i.Batch), ticket: ticket || "-", remark: str(h.MaterialDocumentHeaderText),
        });
      } else if (isOutput && material in FIELD) {
        addProduction(days, date, FIELD[material as keyof typeof FIELD], tonnes(qty, uom));
      } else if (mvt === "601" && material === "TAR") {
        addProduction(days, date, "tar_sold_t", tonnes(qty, uom));
      }
    }
  }

  const names = await supplierNames(cfg, [...new Set(receipts.map((r) => r.vendor))]);
  for (const r of receipts) r.vendor = names.get(r.vendor) ?? r.vendor;
  const opening = countedOn(counts, cfg, prevEnd);
  const closing = countedOn(counts, cfg, end);
  const stocks = STOCKED.filter((c) => opening.has(c) && closing.has(c))
    .map((c) => ({ material: c, opening_t: Math.round(opening.get(c)! * 1000) / 1000, closing_t: Math.round(closing.get(c)! * 1000) / 1000 }));
  return { source: "SAP", receipts, stocks, production: [...days.values()], skipped };
}
