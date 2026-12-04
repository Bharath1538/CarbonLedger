// Simulated Odoo and Tally servers for the ERP connector POC. ALL DATA IS DEMO DATA.
// Both hold the same demo mill month (from generatePack), stored the way each ERP stores it,
// plus a few non-production lines (stationery, lubricant) that the connectors must skip.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { generatePack } from "../../src/lib/datapack/generate";
import { parseCsv } from "../../src/lib/datapack/csv";
import { monthRange } from "../../src/lib/connectors/common";
import { EXAMPLE_TALLY_ITEMS } from "../../src/lib/connectors/tally";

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
    if (tag("SVCURRENTCOMPANY").replace(/&amp;/g, "&") !== TALLY_COMPANY) return out(`<LINEERROR>Could not set 'SVCurrentCompany' to '${tag("SVCURRENTCOMPANY")}'</LINEERROR>`);
    const from = tag("SVFROMDATE"), to = tag("SVTODATE");
    const types = [...xml.replace(/&quot;/g, '"').matchAll(/\$VoucherTypeName = "([^"]+)"/g)].map((m) => m[1]);
    out(vouchers.filter((v) => types.includes(v.type) && ymd(v.date) >= from && ymd(v.date) <= to).map((v) => v.xml).join(""));
  });
  return listen(server, port);
}
