/**
 * Issue detection + carbon mass balance for one month of plant data.
 *
 * Rules follow the EU's CBAM guidance:
 * - Steel uses a mass balance: CO2 = 44/12 × (carbon in − carbon out)       (Guidance No. 5d)
 * - Quantities from purchase records + stock measurement, or meters           (Guidance No. 2 §3)
 * - Data gaps are filled CONSERVATIVELY (emissions not under-estimated):      (Guidance No. 3 §4.10.3)
 *     missing calculation factor -> standard value; unweighed truck -> average of similar loads
 *     + one standard deviation; failed flow meter -> average flow + one standard deviation.
 */
import { MATERIAL, MATERIALS, CO2_PER_C, carbonPerUnit, type Material } from "./materials";
import type { Pack, Receipt } from "./parse";

export interface IssueAction { id: string; label: string; detail: string }
export type NoteSource = "mill" | "ai" | "ai_edited";
export interface Resolution { key: string; action: string; note: string; actor: string; at: string; note_source?: NoteSource }
export interface Issue {
  key: string;
  code: "DUPLICATE" | "UNIT" | "NOT_WEIGHED" | "NO_CERT" | "STOCK_MISSING" | "METER_GAP" | "UNKNOWN" | "PROD_GAP";
  severity: "blocking" | "warning";
  material?: string;
  title: string;
  detail: string;
  rule?: string;
  actions: IssueAction[];
  resolution?: Resolution;
}

const T_UNITS: Record<string, number> = { T: 1, MT: 1, TON: 1, TONNE: 1, KG: 0.001 };
// Legal basis: Implementing Regulation (EU) 2025/2547, Annex II point A.2(5) ("substitute data shall consist of
// conservative estimates"); the method per gap type follows the Commission's Guidance No. 3, §4.10.3.
const GUIDE_GAPS = "Reg. (EU) 2025/2547 Annex II A.2(5) and EU CBAM Guidance No. 3 §4.10.3: substitute data must be conservative";

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const stdev = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const fmt = (n: number, d = 2) => n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Quantity in the material's native unit: tonnes for solids, Nm³ for gas. */
function tonnes(r: Receipt): number | null {
  if (r.qty == null) return null;
  if (r.uom === "NM3") return r.qty;
  const f = T_UNITS[r.uom];
  return f == null ? null : r.qty * f;
}
const isTruck = (r: Receipt) => r.ticket.startsWith("WB-");

/** Comparable weighed truck loads and their average + one standard deviation (conservative estimate). */
export function truckStats(pack: Pack, r: Receipt, excludeGr: Set<string>) {
  const loads = pack.receipts
    .filter((x) => x.material === r.material && isTruck(x) && x.gr_no !== r.gr_no && !excludeGr.has(x.gr_no))
    .map(tonnes)
    .filter((q): q is number => q != null);
  const med = median(loads);
  const normal = loads.filter((q) => q < med * 10); // ignore unit errors when estimating
  return { n: normal.length, ignored: loads.length - normal.length, mean: mean(normal), sd: stdev(normal), estimate: mean(normal) + stdev(normal) };
}
const truckEstimate = (pack: Pack, r: Receipt, excludeGr: Set<string>) => truckStats(pack, r, excludeGr).estimate;
export const truckMedian = (pack: Pack, material: string) =>
  median(pack.receipts.filter((r) => r.material === material && isTruck(r)).map(tonnes).filter((q): q is number => q != null));

function highestCert(pack: Pack, material: string): number | null {
  const vals = pack.certs.filter((c) => c.material === material && Number.isFinite(c.value)).map((c) => c.value);
  return vals.length ? Math.max(...vals) : null;
}

export function meterStats(pack: Pack) {
  const [y, m] = pack.month.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  const byDate = new Map(pack.meter.map((r) => [r.date, r]));
  const valid: number[] = [];
  const missing: string[] = [];
  for (let d = 1; d <= days; d++) {
    const date = `${pack.month}-${String(d).padStart(2, "0")}`;
    const row = byDate.get(date);
    if (row && row.volume_nm3 != null && row.status.toUpperCase() === "OK") valid.push(row.volume_nm3);
    else missing.push(date);
  }
  return { valid, missing, mean: mean(valid), sd: stdev(valid), fill: mean(valid) + stdev(valid), meterId: pack.meter[0]?.meter_id ?? "NG-MAIN-01" };
}

export function detectIssues(pack: Pack): Issue[] {
  const issues: Issue[] = [];

  // Unknown material codes or units
  for (const r of pack.receipts) {
    const m = MATERIAL[r.material];
    const unitOk = m ? (m.unit === "Nm3" ? r.uom === "NM3" : r.uom in T_UNITS) : true;
    if (!m || !unitOk) {
      issues.push({
        key: `UNKNOWN:${r.gr_no}`, code: "UNKNOWN", severity: "blocking", material: r.material,
        title: `${r.gr_no}: ${!m ? `material code ${r.material} not in the material master` : `unit "${r.uom}" not valid for ${m.name}`}`,
        detail: "Map the material or correct the unit, or exclude the row if it is not used in production.",
        actions: [{ id: "exclude", label: "Exclude row", detail: "Not used in the production process" }],
      });
    }
  }

  // Same weighbridge ticket / rake posted twice
  const byTicket = new Map<string, Receipt[]>();
  for (const r of pack.receipts) if (r.ticket && r.ticket !== "-") byTicket.set(r.ticket, [...(byTicket.get(r.ticket) ?? []), r]);
  for (const [ticket, group] of byTicket) {
    if (group.length < 2) continue;
    const [first, ...dups] = [...group].sort((a, b) => a.gr_no.localeCompare(b.gr_no));
    for (const d of dups) {
      issues.push({
        key: `DUPLICATE:${d.gr_no}`, code: "DUPLICATE", severity: "blocking", material: d.material,
        title: `${d.gr_no} repeats weighbridge ticket ${ticket} (already posted as ${first.gr_no})`,
        detail: `${MATERIAL[d.material]?.name ?? d.material}, ${d.qty} ${d.uom} on ${d.date}${d.remark ? ` · ERP remark: "${d.remark}"` : ""}. Counting both would double the delivery.`,
        actions: [
          { id: "exclude", label: `Exclude ${d.gr_no}`, detail: "Duplicate posting of the same truck" },
          { id: "keep", label: "Keep both", detail: "Two separate deliveries (attach evidence for the verifier)" },
        ],
      });
    }
  }

  // Truck not weighed
  for (const r of pack.receipts.filter((x) => x.qty == null)) {
    const est = truckEstimate(pack, r, new Set());
    issues.push({
      key: `NOT_WEIGHED:${r.gr_no}`, code: "NOT_WEIGHED", severity: "blocking", material: r.material,
      title: `${r.gr_no}: ${MATERIAL[r.material]?.name ?? r.material} truck has no weight`,
      detail: `${r.date}, ticket ${r.ticket}${r.remark ? ` · "${r.remark}"` : ""}.`,
      rule: `${GUIDE_GAPS} (missing truck weight: average of similar loads + one standard deviation)`,
      actions: [{ id: "estimate", label: `Use ${fmt(est)} t`, detail: "Average of this month's weighed loads + 1 standard deviation" }],
    });
  }

  // Quantity far outside normal truck loads -> kg typed into a tonnes field
  for (const mat of MATERIALS.filter((m) => m.unit === "t")) {
    const loads = pack.receipts.filter((r) => r.material === mat.code && isTruck(r));
    const med = median(loads.map(tonnes).filter((q): q is number => q != null));
    for (const r of loads) {
      const q = tonnes(r);
      if (q != null && med > 0 && q > med * 20) {
        issues.push({
          key: `UNIT:${r.gr_no}`, code: "UNIT", severity: "blocking", material: mat.code,
          title: `${r.gr_no}: ${fmt(q)} t of ${mat.name.toLowerCase()} on one truck`,
          detail: `A normal load is about ${fmt(med)} t. ${fmt(q)} looks like kilograms entered with unit ${r.uom}.`,
          actions: [
            { id: "convert_kg", label: `Correct to ${fmt(q / 1000)} t`, detail: "Value was entered in kg" },
            { id: "confirm", label: "Quantity is correct", detail: "Keep as posted (attach weighbridge slip)" },
          ],
        });
      }
    }
  }

  // Stock statement missing for a material that was received
  for (const mat of MATERIALS.filter((m) => m.role !== "output" && m.unit === "t")) {
    const got = pack.receipts.some((r) => r.material === mat.code);
    if (got && !pack.stocks.some((s) => s.material === mat.code)) {
      issues.push({
        key: `STOCK_MISSING:${mat.code}`, code: "STOCK_MISSING", severity: "blocking", material: mat.code,
        title: `No opening/closing stock for ${mat.name.toLowerCase()}`,
        detail: "Consumption = receipts + opening stock − closing stock, so it can't be calculated. Upload a stock statement that includes the month-end stockyard survey.",
        actions: [],
      });
    }
  }

  // Lab certificates
  for (const mat of MATERIALS.filter((m) => m.role !== "no-carbon")) {
    const certs = pack.certs.filter((c) => c.material === mat.code && Number.isFinite(c.value));
    if (mat.certPerLot) {
      const lots = [...new Set(pack.receipts.filter((r) => r.material === mat.code).map((r) => r.lot))];
      for (const lot of lots.filter((l) => !certs.some((c) => c.lot === l))) {
        const hi = highestCert(pack, mat.code);
        issues.push({
          key: `NO_CERT:${mat.code}:${lot}`, code: "NO_CERT", severity: "blocking", material: mat.code,
          title: `No lab analysis for ${mat.name.toLowerCase()} lot ${lot}`,
          detail: "Carbon content must come from a laboratory analysis of this lot.",
          rule: `${GUIDE_GAPS} (missing calculation factor: substitute a standard value)`,
          actions: hi == null ? [] : [{ id: "conservative", label: `Use ${fmt(hi)}% carbon`, detail: "Highest certified value for this material this month (conservative)" }],
        });
      }
    } else if (!certs.length) {
      issues.push({
        key: `NO_CERT:${mat.code}:*`, code: "NO_CERT", severity: "blocking", material: mat.code,
        title: `No carbon analysis for ${mat.name.toLowerCase()}`,
        detail: "Upload the monthly composite lab certificate.",
        actions: [],
      });
    }
  }

  // Gas meter outage
  const ms = meterStats(pack);
  if (ms.missing.length) {
    issues.push({
      key: `METER_GAP:${ms.meterId}`, code: "METER_GAP", severity: "blocking", material: "NATGAS",
      title: `Gas meter ${ms.meterId} has no reading for ${ms.missing.length} day(s)`,
      detail: `Missing: ${ms.missing.join(", ")} (historian status not OK).`,
      rule: `${GUIDE_GAPS} (failed flow meter: average flow of the period + one standard deviation)`,
      actions: [{ id: "fill_avg", label: `Fill ${fmt(ms.fill, 0)} Nm³/day`, detail: "Average of valid days + 1 standard deviation" }],
    });
  }

  // Production log completeness (warning only)
  const [y, m] = pack.month.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  if (pack.production.length < days) {
    issues.push({
      key: `PROD_GAP:${pack.month}`, code: "PROD_GAP", severity: "warning", title: `Production log has ${pack.production.length} of ${days} days`,
      detail: "Check that output on missing days is zero (shutdown) and not unrecorded.", actions: [],
    });
  }
  return issues;
}

// ------------------------------------------------------------------------------------------

export type RowStatus = "included" | "excluded" | "corrected" | "estimated" | "missing";
export interface TraceRow { gr_no: string; date: string; vendor: string; qty: number | null; uom: string; qty_t: number; lot: string; ticket: string; status: RowStatus; note?: string }
export interface MaterialLine {
  material: Material;
  receipts_t: number | null;
  opening_t: number | null;
  closing_t: number | null;
  quantity: number | null; // consumption (inputs) or output quantity
  carbonValue: number | null; // weighted % or kg C/Nm3
  carbonNote: string;
  carbon_t: number | null;
  co2_t: number | null; // signed: outputs negative
  rows: TraceRow[];
  certs: { cert_no: string; lot: string; value: number; date: string; lab: string; substituted?: boolean }[];
}
export interface MonthResult {
  month: string;
  lines: MaterialLine[];
  carbonIn_t: number;
  carbonOut_t: number;
  co2_t: number;
  hrc_t: number;
  /** null when a quantity or carbon content is missing, so the month can't be calculated yet */
  see: number | null;
  complete: boolean;
  ready: boolean;
  openBlocking: number;
  issues: Issue[];
  checks: { label: string; ok: boolean; detail: string }[];
}

export function computeMonth(pack: Pack, resolutions: Resolution[]): MonthResult {
  const res = new Map(resolutions.map((r) => [r.key, r]));
  const issues = detectIssues(pack).map((i) => {
    const r = res.get(i.key);
    return r && i.actions.some((a) => a.id === r.action) ? { ...i, resolution: r } : i;
  });
  const act = (key: string) => issues.find((i) => i.key === key)?.resolution?.action;

  const excluded = new Set<string>();
  for (const i of issues) if (i.resolution?.action === "exclude") excluded.add(i.key.split(":")[1]);

  const trace = (r: Receipt): TraceRow => {
    const base = { gr_no: r.gr_no, date: r.date, vendor: r.vendor, qty: r.qty, uom: r.uom, lot: r.lot, ticket: r.ticket };
    if (excluded.has(r.gr_no)) return { ...base, qty_t: 0, status: "excluded", note: "Duplicate / not relevant" };
    if (act(`UNIT:${r.gr_no}`) === "convert_kg") return { ...base, qty_t: (tonnes(r) ?? 0) / 1000, status: "corrected", note: "kg entered as t; ÷1000" };
    if (r.qty == null) {
      return act(`NOT_WEIGHED:${r.gr_no}`) === "estimate"
        ? { ...base, qty_t: truckEstimate(pack, r, excluded), status: "estimated", note: "Average load + 1σ" }
        : { ...base, qty_t: 0, status: "missing", note: "No weight yet" };
    }
    return { ...base, qty_t: tonnes(r) ?? 0, status: "included" };
  };

  const lines: MaterialLine[] = [];
  for (const mat of MATERIALS) {
    const certsAll = pack.certs.filter((c) => c.material === mat.code && Number.isFinite(c.value));
    const certs: MaterialLine["certs"] = certsAll.map((c) => ({ cert_no: c.cert_no, lot: c.lot, value: c.value, date: c.date, lab: c.lab }));
    const rows = pack.receipts.filter((r) => r.material === mat.code).map(trace);

    if (mat.code === "NATGAS") {
      const ms = meterStats(pack);
      const filled = act(`METER_GAP:${ms.meterId}`) === "fill_avg" ? ms.missing.length * ms.fill : 0;
      const qty = ms.valid.reduce((a, b) => a + b, 0) + filled;
      const cv = certs[0]?.value ?? null;
      const carbon = cv == null ? null : qty * carbonPerUnit(cv, mat.basis);
      lines.push({
        material: mat, receipts_t: rows.reduce((a, r) => a + r.qty_t, 0), opening_t: null, closing_t: null, quantity: qty,
        carbonValue: cv, carbonNote: cv == null ? "No gas analysis" : "Supplier gas analysis",
        carbon_t: carbon, co2_t: carbon == null ? null : carbon * CO2_PER_C, rows, certs,
      });
      continue;
    }

    if (mat.role === "output") {
      const qty = pack.production.reduce((a, p) => a + (mat.code === "HRC" ? p.hrc_t : p.tar_sold_t), 0);
      const cv = certs[0]?.value ?? null;
      const carbon = cv == null ? null : qty * carbonPerUnit(cv, mat.basis);
      lines.push({
        material: mat, receipts_t: null, opening_t: null, closing_t: null, quantity: qty, carbonValue: cv,
        carbonNote: cv == null ? "No analysis" : "Monthly QC average", carbon_t: carbon, co2_t: carbon == null ? null : -carbon * CO2_PER_C, rows: [], certs,
      });
      continue;
    }

    const receipts_t = rows.reduce((a, r) => a + r.qty_t, 0);
    const stock = pack.stocks.find((s) => s.material === mat.code);
    const quantity = stock ? receipts_t + stock.opening_t - stock.closing_t : null;

    let carbonValue: number | null = null;
    let carbonNote = "";
    if (mat.role === "no-carbon") {
      carbonValue = 0;
      carbonNote = "Carbon-free input";
    } else if (mat.certPerLot) {
      // Weighted by quantity received per lot; lots without a certificate use the conservative substitute.
      const hi = highestCert(pack, mat.code);
      const byLot = new Map<string, number>();
      for (const r of rows) if (r.status !== "excluded") byLot.set(r.lot, (byLot.get(r.lot) ?? 0) + r.qty_t);
      let w = 0, sum = 0, substituted = false;
      for (const [lot, q] of byLot) {
        const c = certsAll.find((x) => x.lot === lot);
        const v = c?.value ?? hi;
        if (!c) {
          substituted = true;
          if (hi != null) certs.push({ cert_no: "—", lot, value: hi, date: "", lab: act(`NO_CERT:${mat.code}:${lot}`) === "conservative" ? "Conservative substitute" : "Provisional (unresolved)", substituted: true });
        }
        if (v != null) { sum += q * v; w += q; }
      }
      carbonValue = w ? sum / w : null;
      carbonNote = substituted ? "Weighted by lot; one lot substituted" : "Weighted by lot";
    } else {
      carbonValue = certs[0]?.value ?? null;
      carbonNote = carbonValue == null ? "No analysis" : "Monthly composite";
    }
    const carbon = quantity == null || carbonValue == null ? null : quantity * carbonPerUnit(carbonValue, mat.basis);
    lines.push({
      material: mat, receipts_t, opening_t: stock?.opening_t ?? null, closing_t: stock?.closing_t ?? null, quantity,
      carbonValue, carbonNote, carbon_t: carbon, co2_t: carbon == null ? null : carbon * CO2_PER_C, rows, certs,
    });
  }

  const carbonIn_t = lines.filter((l) => l.material.role === "input").reduce((a, l) => a + (l.carbon_t ?? 0), 0);
  const carbonOut_t = lines.filter((l) => l.material.role === "output").reduce((a, l) => a + (l.carbon_t ?? 0), 0);
  const co2_t = (carbonIn_t - carbonOut_t) * CO2_PER_C;
  const hrc_t = lines.find((l) => l.material.code === "HRC")?.quantity ?? 0;
  const openBlocking = issues.filter((i) => i.severity === "blocking" && !i.resolution).length;

  // Cross-checks the verifier will look at
  const gas = lines.find((l) => l.material.code === "NATGAS")!;
  const invoice = gas.receipts_t ?? 0;
  const gasDiff = invoice ? ((gas.quantity ?? 0) - invoice) / invoice : 0;
  const negatives = lines.filter((l) => l.material.role !== "output" && l.quantity != null && l.quantity < 0);
  const checks = [
    { label: "Gas meter vs supplier invoice", ok: Math.abs(gasDiff) <= 0.02, detail: `Meter ${fmt(gas.quantity ?? 0, 0)} Nm³ vs invoice ${fmt(invoice, 0)} Nm³ (${gasDiff >= 0 ? "+" : ""}${fmt(gasDiff * 100, 1)}%, tolerance ±2%)` },
    { label: "No negative consumption", ok: negatives.length === 0, detail: negatives.length ? negatives.map((l) => l.material.name).join(", ") : "All inputs ≥ 0" },
    { label: "Every carbon input has a carbon content", ok: lines.every((l) => l.material.role !== "input" || l.carbonValue != null), detail: "Lab, supplier or conservative substitute" },
  ];

  const complete = lines.every((l) => l.material.role === "no-carbon" || (l.quantity != null && l.carbon_t != null));
  return {
    month: pack.month, lines, carbonIn_t, carbonOut_t, co2_t, hrc_t,
    see: complete && hrc_t ? co2_t / hrc_t : null, complete,
    ready: complete && openBlocking === 0 && checks.every((c) => c.ok), openBlocking, issues, checks,
  };
}
