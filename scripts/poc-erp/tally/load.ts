// Loads the demo mill month into a REAL TallyPrime company over its HTTP/XML port, the way a mill's
// accountant would have keyed it: stock items, suppliers, Receipt Notes (ticket | remark in narration),
// Physical Stock surveys, Manufacturing Journals and Delivery Notes. ALL DATA IS DEMO DATA.
//   npx tsx scripts/poc-erp/tally/load.ts 2026-08 [--educational]
// --educational: TallyPrime without a licence only accepts dates on the 1st, 2nd and 31st, so each
// voucher is moved to the nearest of those days (monthly totals unchanged). Needs a 31-day month
// whose previous month also has 31 days (e.g. 2026-08).
import { seed, TALLY_COMPANY, TALLY_ITEMS } from "../mocks";
import { monthRange } from "../../../src/lib/connectors/common";

const URL = process.env.TALLY_URL ?? "http://localhost:9000";
const month = process.argv[2] ?? "2026-08";
const EDU = process.argv.includes("--educational");
const s = seed(month);
const { prevEnd, end } = monthRange(month);
const NAME = Object.fromEntries(Object.entries(TALLY_ITEMS).map(([n, c]) => [c, n]));
const x = (t: string) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ymd = (d: string) => d.replace(/-/g, "");
const unit = (u: string) => (u === "KG" ? "Kg" : u === "NM3" ? "SCM" : "MT");

function eduDate(d: string) {
  if (!EDU || d === prevEnd) return d;
  const day = Number(d.slice(8));
  return `${d.slice(0, 8)}${day <= 10 ? "01" : day <= 20 ? "02" : "31"}`;
}

async function post(reportName: "All Masters" | "Vouchers", messages: string[], label: string) {
  const body = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${reportName}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${x(TALLY_COMPANY)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${messages.map((m) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${m}</TALLYMESSAGE>`).join("")}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  const res = await fetch(URL, { method: "POST", headers: { "Content-Type": "text/xml" }, body });
  const out = await res.text();
  const n = (t: string) => Number(/<T>(\d+)<\/T>/.exec(out.replace(new RegExp(`<${t}>(\\d+)</${t}>`), "<T>$1</T>"))?.[1] ?? 0);
  const errs = [...out.matchAll(/<LINEERROR>([^<]*)<\/LINEERROR>/g)].map((m) => m[1]);
  console.log(`${label}: created ${n("CREATED")}, altered ${n("ALTERED")}, errors ${n("ERRORS")}, exceptions ${n("EXCEPTIONS")}${errs.length ? ` | ${[...new Set(errs)].slice(0, 5).join(" ; ")}` : ""}`);
  return errs.length + n("ERRORS");
}

const masters = () => {
  const m: string[] = [];
  m.push(`<UNIT NAME="SCM" ACTION="Create"><NAME>SCM</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><ORIGINALNAME>Standard cubic metre</ORIGINALNAME><DECIMALPLACES>0</DECIMALPLACES></UNIT>`);
  const item = (name: string, group: string, base: string, batches: boolean, kgAlt = false) =>
    m.push(`<STOCKITEM NAME="${x(name)}" ACTION="Create"><NAME>${x(name)}</NAME><PARENT>${group}</PARENT><BASEUNITS>${base}</BASEUNITS>` +
      (kgAlt ? `<ADDITIONALUNITS>Kg</ADDITIONALUNITS><DENOMINATOR>1</DENOMINATOR><CONVERSION>1000</CONVERSION>` : "") +
      `<ISBATCHWISEON>${batches ? "Yes" : "No"}</ISBATCHWISEON></STOCKITEM>`);
  for (const [name, code] of Object.entries(TALLY_ITEMS)) {
    const product = ["HOTMETAL", "CRUDE", "HRC", "TAR"].includes(code);
    item(name, product ? "Products" : "Raw Materials", code === "NATGAS" ? "SCM" : "MT", !product && code !== "NATGAS", code === "LIMEST");
  }
  item("Office Stationery", "", "Nos", false);
  const ledger = (name: string, parent: string) => m.push(`<LEDGER NAME="${x(name)}" ACTION="Create"><NAME>${x(name)}</NAME><PARENT>${parent}</PARENT></LEDGER>`);
  for (const v of new Set(s.receipts.map((r) => r.Vendor))) ledger(v, "Sundry Creditors");
  ledger("Office Mart", "Sundry Creditors");
  ledger("Demo Chemicals [DEMO]", "Sundry Debtors");
  m.push(`<VOUCHERTYPE NAME="Manufacturing Journal" ACTION="Create"><NAME>Manufacturing Journal</NAME><PARENT>Stock Journal</PARENT><NUMBERINGMETHOD>Manual</NUMBERINGMETHOD><ISACTIVE>Yes</ISACTIVE></VOUCHERTYPE>`);
  return m;
};

const entry = (tag: string, item: string, qty: number, u: string, inward: boolean, batch = "") => {
  const q = `${qty} ${u}`;
  return `<${tag}><STOCKITEMNAME>${x(item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${inward ? "Yes" : "No"}</ISDEEMEDPOSITIVE><ACTUALQTY>${q}</ACTUALQTY><BILLEDQTY>${q}</BILLEDQTY>` +
    `<BATCHALLOCATIONS.LIST><GODOWNNAME>Main Stockyard</GODOWNNAME>${batch ? `<BATCHNAME>${x(batch)}</BATCHNAME>` : ""}<ACTUALQTY>${q}</ACTUALQTY><BILLEDQTY>${q}</BILLEDQTY></BATCHALLOCATIONS.LIST></${tag}>`;
};
const voucher = (type: string, date: string, no: string, inner: string, party = "", narration = "") =>
  `<VOUCHER VCHTYPE="${x(type)}" ACTION="Create"><DATE>${ymd(eduDate(date))}</DATE><VOUCHERTYPENAME>${x(type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${x(no)}</VOUCHERNUMBER>` +
  (party ? `<PARTYLEDGERNAME>${x(party)}</PARTYLEDGERNAME>` : "") + `<NARRATION>${x(narration)}</NARRATION>${inner}</VOUCHER>`;

const vouchers = () => {
  const v: string[] = [];
  for (const [date, col, no] of [[prevEnd, "Opening_Stock_t", "PS/OPEN"], [end, "Closing_Stock_t", "PS/CLOSE"]] as const) {
    v.push(voucher("Physical Stock", date, `${no}/${month}`, s.stocks.map((r) => entry("ALLINVENTORYENTRIES.LIST", NAME[r.Material_Code], Number(r[col]), "MT", true)).join(""), "", "Month-end stockyard survey"));
  }
  s.receipts.forEach((r, i) => {
    // Tally refuses a 0 quantity: an unweighed truck is booked at the invoice quantity with no ticket (as in Odoo).
    const weighed = Number(r.Quantity) > 0;
    const ticket = !weighed || r.Weighbridge_or_RR === "-" ? "-" : r.Weighbridge_or_RR;
    const remark = r.Remark || (weighed ? "" : "Not weighed: booked at invoice quantity");
    v.push(voucher("Receipt Note", r.Posting_Date, `RN/${month}/${i + 1}`, entry("ALLINVENTORYENTRIES.LIST", NAME[r.Material_Code], weighed ? Number(r.Quantity) : 25, unit(r.UoM), true, r.Lot),
      r.Vendor, `${ticket}${remark ? ` | ${remark}` : ""}`));
  });
  v.push(voucher("Receipt Note", `${month}-05`, `RN/${month}/9001`, entry("ALLINVENTORYENTRIES.LIST", "Office Stationery", 12, "Nos", true), "Office Mart", "- | stationery"));
  for (const p of s.production) {
    const d = ymd(p.Date);
    v.push(voucher("Manufacturing Journal", p.Date, `MJ/${d}`,
      entry("INVENTORYENTRIESIN.LIST", "Hot Metal", Number(p.Hot_Metal_t), "MT", true) + entry("INVENTORYENTRIESIN.LIST", "Crude Steel", Number(p.Crude_Steel_t), "MT", true) + entry("INVENTORYENTRIESIN.LIST", "HR Coil", Number(p.HRC_t), "MT", true),
      "", "Daily production"));
    if (Number(p.Tar_Sold_t) > 0) v.push(voucher("Delivery Note", p.Date, `DN/${d}`, entry("ALLINVENTORYENTRIES.LIST", "Coal Tar", Number(p.Tar_Sold_t), "MT", false), "Demo Chemicals [DEMO]", "Coal tar dispatch"));
  }
  return v;
};

async function main() {
  console.log(`Loading ${month} into Tally company "${TALLY_COMPANY}" at ${URL}${EDU ? " (educational-mode dates)" : ""}`);
  await post("All Masters", masters(), "Masters");
  const v = vouchers();
  for (let i = 0; i < v.length; i += 50) await post("Vouchers", v.slice(i, i + 50), `Vouchers ${i + 1}-${Math.min(i + 50, v.length)}`);
}
if (process.argv[1]?.includes("load")) main().catch((e) => { console.error(e.message); process.exit(1); });
export { vouchers, masters };
