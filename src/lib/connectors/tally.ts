// Tally connector: reads one month of production-material vouchers, read-only, over TallyPrime's
// XML-over-HTTP interface (Help > Settings > Advanced Configuration > HTTP server, default port 9000).
// Tally runs on a PC inside the mill, so this runs in a small agent on the mill's network.
//
// Where the data sits in Tally (inventory vouchers):
//   goods receipts   Receipt Note vouchers: stock item, actual quantity, batch (lot), supplier ledger;
//                    no weighbridge field, so mills type the ticket in the Narration ("WB-50821 | remark")
//   stock levels     Physical Stock vouchers: the stockyard survey counts, posted at each month end
//   production       Manufacturing Journal vouchers (Stock Journal in manufacturing mode): items produced
//   by-product sold  Delivery Note vouchers for the tar item
// Tally identifies items by name, so the mill maps its stock item names to our material codes once.
import { addProduction, ItemCollector, monthRange, normUom, STOCKED, type ErpExtract, type ErpItem, type ErpProductionDay, ErpError, ERP_TIMEOUT_MS } from "./common";

export interface TallyConfig {
  url: string; // e.g. http://localhost:9000
  company: string;
  /** Tally stock item name -> our material code (HOTMETAL / CRUDE / HRC / TAR for products). */
  items: Record<string, string>;
}

/** Codes a Tally stock item can map to: our materials plus the two intermediate products. */
export const TALLY_CODES = ["COKCOAL", "PCICOAL", "COKEPUR", "LIMEST", "DOLO", "SCRAP", "IRONORE", "NATGAS", "HOTMETAL", "CRUDE", "HRC", "TAR"];

/** Example mapping (the demo mill's item names), shown pre-filled in the Tally setup form. */
export const EXAMPLE_TALLY_ITEMS: Record<string, string> = {
  "Coking Coal - Imported": "COKCOAL", "PCI Coal": "PCICOAL", "Met Coke 25-80mm": "COKEPUR",
  "Limestone BF Grade": "LIMEST", "Dolomite SMS Grade": "DOLO", "HMS 1&2 Scrap": "SCRAP",
  "Iron Ore Fines 63%": "IRONORE", "Natural Gas": "NATGAS",
  "Hot Metal": "HOTMETAL", "Crude Steel": "CRUDE", "HR Coil": "HRC", "Coal Tar": "TAR",
};
export const itemMapText = (items: Record<string, string>) => Object.entries(items).map(([n, c]) => `${n} = ${c}`).join("\n");

/** "ERP item name or material number = CODE", one per line -> map (Tally, SAP). Throws a readable error on the first bad line. */
export function parseItemMap(text: string): Record<string, string> {
  const items: Record<string, string> = {};
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const at = line.lastIndexOf("=");
    const name = line.slice(0, at).trim();
    const code = line.slice(at + 1).trim().toUpperCase();
    if (at < 0 || !name) throw new Error(`Item mapping line ${i + 1}: write it as "name = CODE"`);
    if (!TALLY_CODES.includes(code)) throw new Error(`Item mapping line ${i + 1}: "${code}" is not one of ${TALLY_CODES.join(", ")}`);
    items[name] = code;
  });
  if (!Object.keys(items).length) throw new Error("Map at least one Tally stock item to a material code");
  return items;
}

const COLLECTION = "CarbonLedgerVouchers";
const TYPES = ["Receipt Note", "Physical Stock", "Manufacturing Journal", "Delivery Note"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ymd = (d: string) => d.replace(/-/g, "");

export function buildRequest(cfg: Pick<TallyConfig, "company">, from: string, to: string): string {
  const filter = TYPES.map((t) => `$VoucherTypeName = "${t}"`).join(" OR ");
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${COLLECTION}</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${esc(cfg.company)}</SVCURRENTCOMPANY>
<SVFROMDATE>${ymd(from)}</SVFROMDATE><SVTODATE>${ymd(to)}</SVTODATE></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="${COLLECTION}" ISMODIFY="No"><TYPE>Voucher</TYPE>
<FETCH>DATE,VOUCHERTYPENAME,VOUCHERNUMBER,PARTYLEDGERNAME,NARRATION,ALLINVENTORYENTRIES.LIST,INVENTORYENTRIESIN.LIST</FETCH>
<FILTER>CLInventoryTypes</FILTER></COLLECTION>
<SYSTEM TYPE="Formulae" NAME="CLInventoryTypes">${esc(filter)}</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}

// shortcut: tiny tag reader for Tally's flat voucher XML (no nested same-name tags, no CDATA);
// switch to a real XML parser if we meet other Tally layouts. Real Tally may answer in UTF-16.
const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const blocks = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<${tag.replace(/\./g, "\\.")}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag.replace(/\./g, "\\.")}>`, "g"))].map((m) => m[1]);
const val = (xml: string, tag: string) => unesc(blocks(xml, tag)[0]?.trim() ?? "");
const isoDate = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/** "23,680 Kg" / " 23.58 MT" / " 25.620 MT =  25620 Kg" (item with a second unit: base unit first) -> quantity + unit. */
export function qtyUnit(s: string): { qty: number; uom: string } {
  const m = /^\s*(-?[\d,.]+)\s*([^=]*)/.exec(s);
  return m ? { qty: Number(m[1].replace(/,/g, "")), uom: m[2].trim() } : { qty: NaN, uom: "" };
}

async function post(cfg: Pick<TallyConfig, "url">, body: string): Promise<string> {
  const res = await fetch(cfg.url, { method: "POST", headers: { "Content-Type": "text/xml" }, body, signal: AbortSignal.timeout(ERP_TIMEOUT_MS) })
    .catch(() => { throw new ErpError(`Cannot reach Tally at ${cfg.url}. Is TallyPrime open with the HTTP server (port 9000) enabled?`, "unreachable"); });
  if (!res.ok) throw new Error(`Tally: HTTP ${res.status}`);
  return res.text();
}

const COMPANIES = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>CarbonLedgerCompanies</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE>
<COLLECTION NAME="CarbonLedgerCompanies" ISMODIFY="No"><TYPE>Company</TYPE><FETCH>Name</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;

/** Companies open in TallyPrime. Asked first because real TallyPrime stops answering (for minutes) when a
 *  request names a company that isn't open; the list itself answers at once. */
export async function openCompanies(cfg: Pick<TallyConfig, "url">): Promise<string[]> {
  return [...(await post(cfg, COMPANIES)).matchAll(/<COMPANY NAME="([^"]*)"/g)].map((m) => unesc(m[1]));
}

/** Vouchers of the open company between two dates (both the monthly sync and item discovery use this). */
async function fetchVouchers(cfg: Pick<TallyConfig, "url" | "company">, from: string, to: string): Promise<string> {
  const open = await openCompanies(cfg);
  if (!open.includes(cfg.company)) {
    throw new ErpError(`Company "${cfg.company}" is not open in TallyPrime${open.length ? ` (open: ${open.map((c) => `"${c}"`).join(", ")})` : " (no company is open)"}. Open it in TallyPrime, or correct the name.`, "auth");
  }
  const xml = await post(cfg, buildRequest(cfg, from, to));
  const err = val(xml, "LINEERROR");
  if (err) throw new ErpError(`Tally: ${err}`, /SVCurrentCompany/i.test(err) ? "auth" : "other"); // company not open in Tally = fix the connection
  return xml;
}

const SEEN_IN: Record<string, string> = {
  "Receipt Note": "received from supplier", "Physical Stock": "stock count",
  "Manufacturing Journal": "produced", "Delivery Note": "delivered to customer",
};

/** Every stock item used in the window, with its units and how it moved (input for the mapping suggestion). */
export async function discoverTallyItems(cfg: Pick<TallyConfig, "url" | "company">, from: string, to: string): Promise<ErpItem[]> {
  const xml = await fetchVouchers(cfg, from, to);
  const items = new ItemCollector();
  for (const v of blocks(xml, "VOUCHER")) {
    const type = val(v, "VOUCHERTYPENAME");
    for (const e of blocks(v, type === "Manufacturing Journal" ? "INVENTORYENTRIESIN.LIST" : "ALLINVENTORYENTRIES.LIST")) {
      const name = val(e, "STOCKITEMNAME");
      items.add(name, name, qtyUnit(val(e, "ACTUALQTY")).uom, SEEN_IN[type] ?? type, val(v, "PARTYLEDGERNAME"));
    }
  }
  return items.list();
}

export async function fetchTallyMonth(cfg: TallyConfig, month: string): Promise<ErpExtract> {
  const { start, end, prevEnd } = monthRange(month);
  // From the previous month end, so the opening stockyard survey is included.
  const xml = await fetchVouchers(cfg, prevEnd, end);

  const skipped: string[] = [];
  const receipts: ErpExtract["receipts"] = [];
  const opening = new Map<string, number>();
  const closing = new Map<string, number>();
  const days = new Map<string, ErpProductionDay>();
  const FIELD = { HOTMETAL: "hot_metal_t", CRUDE: "crude_steel_t", HRC: "hrc_t" } as const;
  const toTonnes = (q: { qty: number; uom: string }) => (normUom(q.uom) === "KG" ? q.qty / 1000 : q.qty);

  for (const v of blocks(xml, "VOUCHER")) {
    const type = val(v, "VOUCHERTYPENAME");
    const date = isoDate(val(v, "DATE"));
    const no = val(v, "VOUCHERNUMBER");
    const entries = blocks(v, type === "Manufacturing Journal" ? "INVENTORYENTRIESIN.LIST" : "ALLINVENTORYENTRIES.LIST");
    for (const e of entries) {
      const item = val(e, "STOCKITEMNAME");
      const material = cfg.items[item];
      if (!material) { skipped.push(`${type} ${no}: ${item}`); continue; }
      const q = qtyUnit(val(e, "ACTUALQTY"));
      if (type === "Physical Stock") {
        if (date === prevEnd) opening.set(material, toTonnes(q));
        else if (date === end) closing.set(material, toTonnes(q));
      } else if (date < start) {
        continue; // only the opening survey is needed from the previous month
      } else if (type === "Receipt Note") {
        const [ticket, ...remark] = val(v, "NARRATION").split("|").map((s) => s.trim());
        receipts.push({
          gr_no: no, date, material, desc: item, vendor: val(v, "PARTYLEDGERNAME"),
          // Not weighed = no weighbridge/rail ticket (Tally refuses 0 qty, so it's booked at invoice qty), as in Odoo; gas is metered.
          qty: q.qty > 0 && (normUom(q.uom) === "NM3" || (ticket && ticket !== "-")) ? q.qty : null,
          uom: normUom(q.uom), lot: val(blocks(e, "BATCHALLOCATIONS.LIST")[0] ?? "", "BATCHNAME"),
          ticket: ticket || "-", remark: remark.join(" | "),
        });
      } else if (type === "Manufacturing Journal" && material in FIELD) {
        addProduction(days, date, FIELD[material as keyof typeof FIELD], toTonnes(q));
      } else if (type === "Delivery Note" && material === "TAR") {
        addProduction(days, date, "tar_sold_t", toTonnes(q));
      }
    }
  }
  const stocks = STOCKED.filter((c) => opening.has(c) && closing.has(c))
    .map((c) => ({ material: c, opening_t: opening.get(c)!, closing_t: closing.get(c)! }));
  return { source: "Tally", receipts, stocks, production: [...days.values()], skipped };
}
