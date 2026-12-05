// Simulated Odoo and Tally servers for the ERP connector POC. ALL DATA IS DEMO DATA.
// Both hold the same demo mill month (from generatePack), stored the way each ERP stores it,
// plus a few non-production lines (stationery, lubricant) that the connectors must skip.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { generatePack } from "../../src/lib/datapack/generate";
import { parseCsv } from "../../src/lib/datapack/csv";
import { monthRange } from "../../src/lib/connectors/common";
import { EXAMPLE_TALLY_ITEMS } from "../../src/lib/connectors/tally";
import { EXAMPLE_SAP_ITEMS } from "../../src/lib/connectors/sap";

export const ODOO_KEY = "demo-odoo-api-key";
export const TALLY_COMPANY = "Kaveri Steel Ltd [DEMO]";

/** The mill's Tally stock item names, mapped once to our material codes (part of connector setup). */
export const TALLY_ITEMS = EXAMPLE_TALLY_ITEMS;
const TALLY_NAME = Object.fromEntries(Object.entries(TALLY_ITEMS).map(([n, c]) => [c, n]));
const PRODUCT_NAME: Record<string, string> = { HOTMETAL: "Hot metal", CRUDE: "Crude steel", HRC: "Hot-rolled coil CN 7208", TAR: "Coal tar" };

/** The demo month as plain rows (what really happened at the plant, errors included). */
export function seed(month: string) {
  const files = generatePack(month, "dec");
  return {
    files,
    receipts: parseCsv(files.goods_receipts),
    stocks: parseCsv(files.stock_statement),
    production: parseCsv(files.production_log),
  };
}

function listen(server: http.Server, port = 0): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => {
    const { port } = server.address() as AddressInfo;
    resolve({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(() => r())) });
  }));
}
const body = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => resolve(s)); });

// ---------------------------------------------------------------- Odoo (External JSON-2 API)
type Rec = Record<string, unknown>;

export function startMockOdoo(month: string) {
  const s = seed(month);
  const { start } = monthRange(month);
  let nextId = 1;
  const products = new Map<string, [number, string]>();
  const product = (code: string, label: string) => {
    if (!products.has(code)) products.set(code, [nextId++, `[${code}] ${label}`]);
    return products.get(code)!;
  };
  const uom = (u: string): [number, string] => (u === "KG" ? [2, "kg"] : u === "NM3" ? [3, "m³"] : [1, "t"]);
  const db: Record<string, Rec[]> = { "stock.move.line": [], "stock.picking": [], "mrp.production": [] };

  const receive = (r: Record<string, string>, i: number) => {
    const pickingId = 1000 + i;
    const ref = `KS/IN/${String(pickingId).padStart(5, "0")}`;
    db["stock.picking"].push({ id: pickingId, name: ref, x_weighbridge_ticket: r.Weighbridge_or_RR === "-" ? false : r.Weighbridge_or_RR, note: r.Remark ? `<p>${r.Remark}</p>` : false });
    db["stock.move.line"].push({
      id: 5000 + i, reference: ref, date: `${r.Posting_Date} 09:30:00`, state: "done", picking_code: "incoming",
      product_id: product(r.Material_Code, r.Material_Desc), quantity: r.Quantity === "" ? 0 : Number(r.Quantity),
      product_uom_id: uom(r.UoM), lot_id: r.Lot ? [9000 + i, r.Lot] : false,
      picking_id: [pickingId, ref], picking_partner_id: [300, r.Vendor],
    });
  };
  s.receipts.forEach(receive);
  // Not production materials: must never reach the CBAM data.
  receive({ Material_Code: "STAT-001", Material_Desc: "A4 copier paper", Vendor: "Office Mart", Quantity: "40", UoM: "KG", Lot: "", Weighbridge_or_RR: "-", Remark: "", Posting_Date: `${month}-03` }, s.receipts.length);
  receive({ Material_Code: "LUB-220", Material_Desc: "Gear oil ISO VG 220", Vendor: "Lubes Co", Quantity: "0.8", UoM: "T", Lot: "", Weighbridge_or_RR: "-", Remark: "", Posting_Date: `${month}-11` }, s.receipts.length + 1);

  for (const p of s.production) {
    for (const [code, col] of [["HOTMETAL", "Hot_Metal_t"], ["CRUDE", "Crude_Steel_t"], ["HRC", "HRC_t"]]) {
      const id = nextId++;
      db["mrp.production"].push({ id, name: `KS/MO/${id}`, state: "done", product_id: product(code, PRODUCT_NAME[code]), qty_produced: Number(p[col]), date_finished: `${p.Date} 18:00:00` });
    }
    if (Number(p.Tar_Sold_t) > 0) {
      db["stock.move.line"].push({ id: nextId++, reference: `KS/OUT/${nextId}`, date: `${p.Date} 15:00:00`, state: "done", picking_code: "outgoing", product_id: product("TAR", PRODUCT_NAME.TAR), quantity: Number(p.Tar_Sold_t) });
    }
  }
  const stock = new Map(s.stocks.map((r) => [r.Material_Code, { opening: Number(r.Opening_Stock_t), closing: Number(r.Closing_Stock_t) }]));

  const field = (rec: Rec, f: string) => (f === "product_id.default_code" ? /^\[([^\]]+)\]/.exec((rec.product_id as [number, string])[1])?.[1] : rec[f]);
  const match = (rec: Rec, domain: [string, string, unknown][]) => domain.every(([f, op, v]) => {
    const x = field(rec, f) as string | number;
    if (op === "=") return x === v;
    if (op === "in") return (v as unknown[]).includes(x);
    if (op === ">=") return x >= (v as string);
    if (op === "<") return x < (v as string);
    throw new Error(`mock Odoo: operator ${op} not supported`);
  });

  const server = http.createServer(async (req, res) => {
    const send = (code: number, data: unknown) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    if (req.headers.authorization !== `bearer ${ODOO_KEY}`) return send(401, { name: "AccessDenied", message: "Invalid API key" });
    const m = /^\/json\/2\/([\w.]+)\/search_read$/.exec(req.url ?? "");
    if (req.method !== "POST" || !m) return send(404, { message: "Not found" });
    const { domain = [], fields = [], context = {} } = JSON.parse(await body(req)) as { domain: [string, string, unknown][]; fields: string[]; context: { to_date?: string } };
    let rows: Rec[];
    if (m[1] === "product.product") {
      // qty_available as of context.to_date: before the month = opening survey, after = closing survey
      rows = [...stock].map(([code, q]) => ({ id: product(code, code)[0], default_code: code, qty_available: (context.to_date ?? "9") <= `${start} 00:00:00` ? q.opening : q.closing }));
    } else rows = db[m[1]] ?? [];
    send(200, rows.filter((r) => match(r, domain)).map((r) => Object.fromEntries(fields.map((f) => [f, r[f] ?? false]))));
  });
  return listen(server);
}

// ---------------------------------------------------------------- Tally (XML over HTTP)
export function startMockTally(month: string, port = 0) {
  const s = seed(month);
  const { prevEnd, end } = monthRange(month);
  const x = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const ymd = (d: string) => d.replace(/-/g, "");
  const unit = (u: string) => (u === "KG" ? "Kg" : u === "NM3" ? "Nm3" : "MT");
  const entry = (tag: string, item: string, qty: string, batch = "") =>
    `<${tag}><STOCKITEMNAME>${x(item)}</STOCKITEMNAME><ACTUALQTY> ${qty}</ACTUALQTY>` +
    (batch ? `<BATCHALLOCATIONS.LIST><GODOWNNAME>Main Stockyard</GODOWNNAME><BATCHNAME>${x(batch)}</BATCHNAME></BATCHALLOCATIONS.LIST>` : "") + `</${tag}>`;
  const vouchers: { type: string; date: string; xml: string }[] = [];
  const voucher = (type: string, date: string, no: string, inner: string, party = "", narration = "") =>
    vouchers.push({ type, date, xml: `<VOUCHER VCHTYPE="${x(type)}"><DATE>${ymd(date)}</DATE><VOUCHERTYPENAME>${x(type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${x(no)}</VOUCHERNUMBER><PARTYLEDGERNAME>${x(party)}</PARTYLEDGERNAME><NARRATION>${x(narration)}</NARRATION>${inner}</VOUCHER>` });

  s.receipts.forEach((r, i) => {
    const ticket = r.Weighbridge_or_RR === "-" ? "" : r.Weighbridge_or_RR;
    voucher("Receipt Note", r.Posting_Date, `RN/${i + 1}`, entry("ALLINVENTORYENTRIES.LIST", TALLY_NAME[r.Material_Code], `${r.Quantity || 0} ${unit(r.UoM)}`, r.Lot),
      r.Vendor, `${ticket || "-"}${r.Remark ? ` | ${r.Remark}` : ""}`); // narration convention: "<ticket> | <remark>"
  });
  voucher("Receipt Note", `${end.slice(0, 8)}05`, "RN/9001", entry("ALLINVENTORYENTRIES.LIST", "Office Stationery", "12 Nos"), "Office Mart");
  for (const [date, col] of [[prevEnd, "Opening_Stock_t"], [end, "Closing_Stock_t"]] as const) {
    voucher("Physical Stock", date, `PS/${ymd(date)}`, s.stocks.map((r) => entry("ALLINVENTORYENTRIES.LIST", TALLY_NAME[r.Material_Code], `${r[col]} MT`)).join(""), "", "Month-end stockyard survey");
  }
  for (const p of s.production) {
    voucher("Manufacturing Journal", p.Date, `MJ/${ymd(p.Date)}`,
      entry("INVENTORYENTRIESIN.LIST", "Hot Metal", `${p.Hot_Metal_t} MT`) + entry("INVENTORYENTRIESIN.LIST", "Crude Steel", `${p.Crude_Steel_t} MT`) + entry("INVENTORYENTRIESIN.LIST", "HR Coil", `${p.HRC_t} MT`));
    if (Number(p.Tar_Sold_t) > 0) voucher("Delivery Note", p.Date, `DN/${ymd(p.Date)}`, entry("ALLINVENTORYENTRIES.LIST", "Coal Tar", `${p.Tar_Sold_t} MT`), "Demo Chemicals [DEMO]");
  }
  voucher("Sales", end, "S/1", entry("ALLINVENTORYENTRIES.LIST", "HR Coil", "500 MT"), "Rheinstahl Handel"); // filtered out by the request

  const server = http.createServer(async (req, res) => {
    const xml = await body(req);
    const tag = (t: string) => /<(\w+)>([^<]*)<\/\1>/.exec(xml.slice(xml.indexOf(`<${t}>`)))?.[2] ?? "";
    const out = (inner: string) => { res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" }); res.end(`<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${inner}</COLLECTION></DATA></BODY></ENVELOPE>`); };
    if (xml.includes("<TYPE>Company</TYPE>")) return out(`<COMPANY NAME="${x(TALLY_COMPANY)}"><NAME>${x(TALLY_COMPANY)}</NAME></COMPANY>`); // open companies
    if (tag("SVCURRENTCOMPANY").replace(/&amp;/g, "&") !== TALLY_COMPANY) return out(`<LINEERROR>Could not set 'SVCurrentCompany' to '${tag("SVCURRENTCOMPANY")}'</LINEERROR>`);
    const from = tag("SVFROMDATE"), to = tag("SVTODATE");
    const types = [...xml.replace(/&quot;/g, '"').matchAll(/\$VoucherTypeName = "([^"]+)"/g)].map((m) => m[1]);
    out(vouchers.filter((v) => types.includes(v.type) && ymd(v.date) >= from && ymd(v.date) <= to).map((v) => v.xml).join(""));
  });
  return listen(server, port);
}

// ---------------------------------------------------------------- SAP S/4HANA (OData v2, same JSON as the SAP API sandbox)
export const SAP_USER = "CL_COMM_USER";
export const SAP_PASSWORD = "demo-sap-password";
export const SAP_PLANT = "1710";
/** OAuth 2.0 client the mill's SAP admin registers for CarbonLedger ("Sign in with SAP"). */
export const SAP_CLIENT_ID = "CARBONLEDGER";
export const SAP_CLIENT_SECRET = "demo-client-secret";
/** The mill's SAP material numbers (numeric, as in most S/4HANA systems), mapped once to our codes. */
export const SAP_ITEMS = EXAMPLE_SAP_ITEMS;
const SAP_NO = Object.fromEntries(Object.entries(SAP_ITEMS).map(([n, c]) => [c, n]));
/** Material master descriptions (A_ProductDescription, max 40 characters, as a mill would key them). */
const SAP_DESCRIPTIONS: Record<string, string> = {
  "100000101": "COKING COAL HCC IMPORTED", "100000102": "PCI COAL LV", "100000103": "MET COKE 25-80MM PURCHASED",
  "100000104": "LIMESTONE BF GRADE", "100000105": "DOLOMITE SMS GRADE", "100000106": "STEEL SCRAP HMS 1&2",
  "100000107": "IRON ORE FINES FE 63%", "100000108": "NATURAL GAS PIPELINE",
  "200000001": "HOT METAL", "200000002": "CRUDE STEEL SLAB", "200000003": "HR COIL 2.0-12MM", "200000004": "COAL TAR",
  "300000017": "PAPER A4 80GSM",
};

export function startMockSap(month: string, port = 0) {
  const s = seed(month);
  const { prevEnd, end } = monthRange(month);
  const odataDate = (d: string) => `/Date(${Date.parse(`${d}T00:00:00Z`)})/`;
  const unit = (u: string) => (u === "KG" ? ["KG", "KGM"] : u === "NM3" ? ["M3", "MTQ"] : ["TO", "TNE"]);
  const suppliers = new Map<string, string>(); // name -> number
  const supplierNo = (name: string) => { if (!suppliers.has(name)) suppliers.set(name, String(17300001 + suppliers.size)); return suppliers.get(name)!; };
  let docNo = 5000000001;
  const headers: Rec[] = [];
  const doc = (date: string, items: Rec[], ref = "", text = "") => {
    const MaterialDocument = String(docNo++);
    headers.push({ MaterialDocumentYear: date.slice(0, 4), MaterialDocument, PostingDate: odataDate(date), DocumentDate: odataDate(date),
      ReferenceDocument: ref, MaterialDocumentHeaderText: text,
      to_MaterialDocumentItem: { results: items.map((it, k) => ({ MaterialDocumentYear: date.slice(0, 4), MaterialDocument, MaterialDocumentItem: String(k + 1), Plant: SAP_PLANT,
        StorageLocation: "171A", Batch: "", Supplier: "", ManufacturingOrder: "", Customer: "", GoodsMovementIsCancelled: false, ReversedMaterialDocument: "", ...it })) } });
    return MaterialDocument;
  };
  const qtyFields = (qty: number, u: string) => { const [sap, iso] = unit(u); return { QuantityInEntryUnit: String(qty), EntryUnit: sap, EntryUnitISOCode: iso, MaterialBaseUnit: sap }; };

  for (const r of s.receipts) {
    const weighed = Number(r.Quantity) > 0;
    // SAP refuses a 0 quantity: an unweighed truck is posted at the invoice quantity with no delivery note / ticket.
    doc(r.Posting_Date, [{ GoodsMovementType: "101", Material: SAP_NO[r.Material_Code], Supplier: supplierNo(r.Vendor), PurchaseOrder: "4500000001", Batch: r.Lot,
      MaterialDocumentItemText: r.Material_Desc, ...qtyFields(weighed ? Number(r.Quantity) : 25, r.UoM) }],
      weighed && r.Weighbridge_or_RR !== "-" ? r.Weighbridge_or_RR : "", r.Remark);
  }
  // A receipt posted twice by mistake and reversed (102): both must be ignored.
  const wrong = doc(`${month}-07`, [{ GoodsMovementType: "101", Material: SAP_NO.SCRAP, Supplier: supplierNo("Demo Recyclers [DEMO]"), Batch: "SCRAP-X", GoodsMovementIsCancelled: true, ...qtyFields(21.4, "T") }], "WB-99999");
  doc(`${month}-07`, [{ GoodsMovementType: "102", Material: SAP_NO.SCRAP, Supplier: supplierNo("Demo Recyclers [DEMO]"), Batch: "SCRAP-X", ReversedMaterialDocument: wrong, ...qtyFields(21.4, "T") }], "WB-99999");
  doc(`${month}-05`, [{ GoodsMovementType: "101", Material: "300000017", Supplier: supplierNo("Office Mart"), MaterialDocumentItemText: "A4 copier paper", QuantityInEntryUnit: "40", EntryUnit: "PC", EntryUnitISOCode: "PCE" }], "DN-5521");
  for (const p of s.production) {
    doc(p.Date, [["HOTMETAL", p.Hot_Metal_t], ["CRUDE", p.Crude_Steel_t], ["HRC", p.HRC_t]].map(([c, q]) =>
      ({ GoodsMovementType: "101", Material: SAP_NO[c], ManufacturingOrder: `100${p.Date.replace(/-/g, "")}`, ...qtyFields(Number(q), "T") })));
    doc(p.Date, [{ GoodsMovementType: "261", Material: SAP_NO.IRONORE, ManufacturingOrder: `100${p.Date.replace(/-/g, "")}`, ...qtyFields(450, "T") }]); // consumption: not read
    if (Number(p.Tar_Sold_t) > 0) doc(p.Date, [{ GoodsMovementType: "601", Material: SAP_NO.TAR, Customer: "17100001", ...qtyFields(Number(p.Tar_Sold_t), "T") }]);
  }

  // Month-end stockyard surveys as physical inventory documents (plus a deleted line and a superseded count).
  const counts: Rec[] = [];
  let piNo = 100000001;
  for (const [date, col] of [[prevEnd, "Opening_Stock_t"], [end, "Closing_Stock_t"]] as const) {
    const PhysicalInventoryDocument = String(piNo++);
    s.stocks.forEach((r, k) => counts.push({ PhysicalInventoryDocument, PhysicalInventoryDocumentItem: String(k + 1), Plant: SAP_PLANT, Material: SAP_NO[r.Material_Code],
      PhysicalInventoryLastCountDate: odataDate(date), PhysicalInventoryItemIsCounted: true, PhysInvtryItemIsDeleted: false, PhysInvtryItemIsRecounted: false,
      Quantity: String(r[col]), MaterialBaseUnit: "TO" }));
    counts.push({ PhysicalInventoryDocument, PhysicalInventoryDocumentItem: "90", Plant: SAP_PLANT, Material: SAP_NO.COKCOAL, PhysicalInventoryLastCountDate: odataDate(date),
      PhysicalInventoryItemIsCounted: true, PhysInvtryItemIsDeleted: false, PhysInvtryItemIsRecounted: true, Quantity: "99999", MaterialBaseUnit: "TO" });
    counts.push({ PhysicalInventoryDocument, PhysicalInventoryDocumentItem: "91", Plant: SAP_PLANT, Material: SAP_NO.SCRAP, PhysicalInventoryLastCountDate: odataDate(date),
      PhysicalInventoryItemIsCounted: true, PhysInvtryItemIsDeleted: true, PhysInvtryItemIsRecounted: false, Quantity: "88888", MaterialBaseUnit: "TO" });
  }

  const ms = (odata: string) => Number(/\((-?\d+)/.exec(odata)?.[1]);
  const lit = (s: string) => Date.parse(`${s}Z`);
  // OAuth 2.0 like SAP's ABAP OAuth server (/sap/bc/sec/oauth2/authorize and /token).
  const codes = new Map<string, string>(); // code -> redirect_uri
  const refreshTokens = new Set<string>();
  const accessTokens = new Map<string, number>(); // token -> expiry
  const token = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  const issue = () => {
    const access = token(), refresh = token();
    accessTokens.set(access, Date.now() + 3600_000); refreshTokens.add(refresh);
    return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope: "API_MATERIAL_DOCUMENT_SRV_0001" };
  };
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const loginPage = (q: URLSearchParams, error = "") => `<!doctype html><html><head><meta charset="utf-8"><title>SAP sign-in (simulated)</title>
<style>body{font:15px system-ui;background:#f5f6f7;display:grid;place-items:center;min-height:100vh;margin:0}form{background:#fff;padding:28px 32px;border-radius:10px;box-shadow:0 2px 12px #0002;width:360px}
h1{font-size:18px;margin:0 0 4px}p{color:#555;margin:6px 0 14px}label{display:block;margin:10px 0 4px;font-weight:600}input{width:100%;padding:8px;box-sizing:border-box}
ul{color:#333;padding-left:18px}.row{display:flex;gap:10px;margin-top:18px}button{flex:1;padding:9px;border-radius:6px;border:1px solid #0a6ed1;font-weight:600}
.allow{background:#0a6ed1;color:#fff}.deny{background:#fff;color:#0a6ed1}.err{color:#b00}</style></head><body>
<form method="post" action="/sap/bc/sec/oauth2/authorize"><h1>SAP S/4HANA (simulated)</h1><p>Kaveri Steel Ltd [DEMO] · plant ${SAP_PLANT}</p>
<p><b>CarbonLedger</b> asks for read access to:</p><ul>${(q.get("scope") ?? "").split(" ").map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
${error ? `<p class="err">${esc(error)}</p>` : ""}<label>User</label><input name="user" autocomplete="off"><label>Password</label><input name="password" type="password">
${[...q].map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("")}
<div class="row"><button class="deny" name="decision" value="deny">Deny</button><button class="allow" name="decision" value="allow">Allow</button></div></form></body></html>`;

  const server = http.createServer(async (req, res) => {
    const out = (status: number, data: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/sap/bc/sec/oauth2/authorize") {
      const q = req.method === "POST" ? new URLSearchParams(await body(req)) : u.searchParams;
      if (q.get("client_id") !== SAP_CLIENT_ID || q.get("response_type") !== "code" || !q.get("redirect_uri")) return out(400, { error: "invalid_request" });
      const back = (p: Record<string, string>) => { res.writeHead(302, { Location: `${q.get("redirect_uri")}?${new URLSearchParams({ ...p, state: q.get("state") ?? "" })}` }); res.end(); };
      if (req.method !== "POST") { res.writeHead(200, { "Content-Type": "text/html" }); return res.end(loginPage(q)); }
      if (q.get("decision") === "deny") return back({ error: "access_denied" });
      if (q.get("user") !== SAP_USER || q.get("password") !== SAP_PASSWORD) {
        const keep = new URLSearchParams([...q].filter(([k]) => !["user", "password", "decision"].includes(k)));
        res.writeHead(200, { "Content-Type": "text/html" }); return res.end(loginPage(keep, "Wrong user or password."));
      }
      const code = token(); codes.set(code, q.get("redirect_uri")!);
      return back({ code });
    }
    if (u.pathname === "/sap/bc/sec/oauth2/token") {
      if (req.headers.authorization !== `Basic ${Buffer.from(`${SAP_CLIENT_ID}:${SAP_CLIENT_SECRET}`).toString("base64")}`) return out(401, { error: "invalid_client" });
      const f = new URLSearchParams(await body(req));
      if (f.get("grant_type") === "authorization_code" && codes.get(f.get("code") ?? "") === f.get("redirect_uri")) { codes.delete(f.get("code")!); return out(200, issue()); }
      if (f.get("grant_type") === "refresh_token" && refreshTokens.delete(f.get("refresh_token") ?? "")) return out(200, issue()); // rotates
      return out(400, { error: "invalid_grant" });
    }
    const basic = `Basic ${Buffer.from(`${SAP_USER}:${SAP_PASSWORD}`).toString("base64")}`;
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (req.headers.authorization !== basic && !(bearer && (accessTokens.get(bearer) ?? 0) > Date.now())) return out(401, { error: { message: { value: "Unauthorized" } } });
    const filter = u.searchParams.get("$filter") ?? "";
    const top = Number(u.searchParams.get("$top") ?? 1000), skip = Number(u.searchParams.get("$skip") ?? 0);
    const page = (rows: Rec[]) => out(200, { d: { results: rows.slice(skip, skip + top) } });
    const dates = [...filter.matchAll(/datetime'([^']+)'/g)].map((m) => lit(m[1]));
    if (u.pathname.endsWith("/API_MATERIAL_DOCUMENT_SRV/A_MaterialDocumentHeader")) {
      return page(dates.length === 2 ? headers.filter((h) => ms(h.PostingDate as string) >= dates[0] && ms(h.PostingDate as string) <= dates[1]) : headers);
    }
    if (u.pathname.endsWith("/API_PHYSICAL_INVENTORY_DOC_SRV/A_PhysInventoryDocItem")) {
      return page(dates.length ? counts.filter((c) => dates.includes(ms(c.PhysicalInventoryLastCountDate as string))) : counts);
    }
    if (u.pathname.endsWith("/API_PRODUCT_SRV/A_ProductDescription")) {
      const ids = [...filter.matchAll(/Product eq '([^']+)'/g)].map((m) => m[1]);
      return page(Object.entries(SAP_DESCRIPTIONS).filter(([no]) => ids.includes(no)).map(([Product, ProductDescription]) => ({ Product, Language: "EN", ProductDescription })));
    }
    if (u.pathname.endsWith("/API_BUSINESS_PARTNER/A_Supplier")) {
      const ids = [...filter.matchAll(/Supplier eq '([^']+)'/g)].map((m) => m[1]);
      return page([...suppliers].filter(([, no]) => ids.includes(no)).map(([SupplierName, Supplier]) => ({ Supplier, SupplierName })));
    }
    out(404, { error: { message: { value: "Resource not found" } } });
  });
  // revokeAccess(): the mill's SAP admin withdraws the approval (all tokens stop working).
  return listen(server, port).then((x) => ({ ...x, revokeAccess: () => { refreshTokens.clear(); accessTokens.clear(); } }));
}
