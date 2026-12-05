// Odoo connector: reads one month of production-material data, read-only, over Odoo's
// External JSON-2 API (Odoo 19+): POST /json/2/<model>/search_read with a bearer API key.
//
// Where the data sits in Odoo:
//   goods receipts   stock.move.line  (picking_code = incoming, state = done)  + stock.picking for the ticket
//   stock levels     product.product.qty_available with context.to_date  (stock as of a date,
//                    which includes the month-end stockyard survey posted as an inventory adjustment)
//   production       mrp.production   (state = done, qty_produced, date_finished)
//   by-product sold  stock.move.line  (picking_code = outgoing) for the tar product
// Odoo has no weighbridge field: we read a custom field x_weighbridge_ticket on the receipt (added with Studio).
import { addProduction, isProductionMaterial, monthRange, normUom, STOCKED, type ErpExtract, type ErpProductionDay, ErpError, ERP_TIMEOUT_MS } from "./common";

export interface OdooConfig { url: string; apiKey: string; database?: string }
type M2O = [number, string] | false;
type Rec = Record<string, unknown>;

async function searchRead(cfg: OdooConfig, model: string, domain: unknown[], fields: string[], context?: Rec): Promise<Rec[]> {
  const res = await fetch(`${cfg.url}/json/2/${model}/search_read`, {
    method: "POST",
    headers: {
      Authorization: `bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
      ...(cfg.database ? { "X-Odoo-Database": cfg.database } : {}),
    },
    body: JSON.stringify({ domain, fields, context }),
    signal: AbortSignal.timeout(ERP_TIMEOUT_MS),
  }).catch(() => { throw new ErpError(`Cannot reach Odoo at ${cfg.url}`, "unreachable"); });
  if (res.status === 401) throw new ErpError("Odoo refused the API key (wrong, expired or revoked)", "auth");
  if (res.status === 404) throw new ErpError(`No Odoo JSON-2 API at ${cfg.url} (Odoo 19 or later needed), or wrong database`, "auth");
  if (!res.ok) throw new Error(`Odoo ${model}: HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`.trim());
  return (await res.json()) as Rec[];
}

/** Connection test: which of our material codes exist in Odoo as product Internal Reference. */
export async function pingOdoo(cfg: OdooConfig): Promise<string[]> {
  const rows = await searchRead(cfg, "product.product", [["default_code", "in", [...STOCKED, "NATGAS", "HOTMETAL", "CRUDE", "HRC", "TAR"]]], ["default_code"]);
  return [...new Set(rows.map((r) => String(r.default_code)))];
}

const name = (v: unknown) => (Array.isArray(v) ? String(v[1]) : "");
/** Odoo shows products as "[DEFAULT_CODE] Name"; the internal reference is our material code. */
const code = (v: unknown) => /^\[([^\]]+)\]/.exec(name(v))?.[1] ?? "";
const label = (v: unknown) => name(v).replace(/^\[[^\]]+\]\s*/, "");
// shortcut: takes the UTC date of Odoo datetimes; convert with the plant's timezone before using real data.
const day = (dt: unknown) => String(dt).slice(0, 10);

export async function fetchOdooMonth(cfg: OdooConfig, month: string): Promise<ErpExtract> {
  const { start, next } = monthRange(month);
  const inMonth = (f: string) => [[f, ">=", `${start} 00:00:00`], [f, "<", `${next} 00:00:00`]];
  const skipped: string[] = [];

  // Goods receipts
  const lines = await searchRead(cfg, "stock.move.line",
    [["picking_code", "=", "incoming"], ["state", "=", "done"], ...inMonth("date")],
    ["id", "reference", "date", "product_id", "quantity", "product_uom_id", "lot_id", "picking_id", "picking_partner_id"]);
  const pickingIds = [...new Set(lines.map((l) => (l.picking_id as M2O) && (l.picking_id as [number, string])[0]).filter(Boolean))];
  const pickings = new Map((await searchRead(cfg, "stock.picking", [["id", "in", pickingIds]], ["id", "x_weighbridge_ticket", "note"]))
    .map((p) => [p.id as number, p]));
  const receipts = lines.flatMap((l) => {
    const material = code(l.product_id);
    if (!isProductionMaterial(material)) { skipped.push(`${l.reference}: ${name(l.product_id)}`); return []; }
    const p = pickings.get((l.picking_id as [number, string])[0]);
    const qty = Number(l.quantity);
    const uom = normUom(name(l.product_uom_id));
    // Solid materials need a weighbridge / rake ticket; without one the posted quantity is the supplier's figure, not a weight.
    const weighed = qty > 0 && (uom === "NM3" || Boolean(p?.x_weighbridge_ticket));
    return [{
      gr_no: `${l.reference}:${l.id}`, // a receipt can have several lines, so the line id keeps it unique
      date: day(l.date), material, desc: label(l.product_id), vendor: name(l.picking_partner_id),
      qty: weighed ? qty : null,
      uom, lot: name(l.lot_id),
      ticket: String(p?.x_weighbridge_ticket || "-"), remark: String(p?.note || "").replace(/<[^>]+>/g, ""),
    }];
  });

  // Opening and closing stock: stock as of the end of the previous month and of this month
  const stockAt = async (toDate: string) => new Map((await searchRead(cfg, "product.product",
    [["default_code", "in", STOCKED]], ["default_code", "qty_available"], { to_date: toDate }))
    .map((p) => [String(p.default_code), Number(p.qty_available)]));
  const [opening, closing] = await Promise.all([stockAt(`${start} 00:00:00`), stockAt(`${next} 00:00:00`)]);
  const stocks = STOCKED.filter((c) => opening.has(c) && closing.has(c))
    .map((c) => ({ material: c, opening_t: opening.get(c)!, closing_t: closing.get(c)! }));

  // Production (finished manufacturing orders) and tar sold (deliveries)
  const days = new Map<string, ErpProductionDay>();
  const FIELD = { HOTMETAL: "hot_metal_t", CRUDE: "crude_steel_t", HRC: "hrc_t" } as const;
  for (const mo of await searchRead(cfg, "mrp.production", [["state", "=", "done"], ...inMonth("date_finished")],
    ["name", "product_id", "qty_produced", "date_finished"])) {
    const f = FIELD[code(mo.product_id) as keyof typeof FIELD];
    if (f) addProduction(days, day(mo.date_finished), f, Number(mo.qty_produced));
    else skipped.push(`${mo.name}: ${name(mo.product_id)}`);
  }
  for (const l of await searchRead(cfg, "stock.move.line",
    [["picking_code", "=", "outgoing"], ["state", "=", "done"], ["product_id.default_code", "=", "TAR"], ...inMonth("date")],
    ["date", "quantity"])) addProduction(days, day(l.date), "tar_sold_t", Number(l.quantity));

  return { source: "Odoo", receipts, stocks, production: [...days.values()], skipped };
}
