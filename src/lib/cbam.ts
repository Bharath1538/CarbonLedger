// CBAM calculator for the demo product: hot-rolled flat steel (CN 7208) from India.
//
// Every constant below comes from a public source. See README "Sources" for links.
// - Default value 4.28 tCO2e/t for India, CN 7208, route (C) BF/BOF:
//   EU default values spreadsheet v2 (Implementing Reg. 2025/2621 as corrected by 2026/1740).
// - Steel counts DIRECT emissions only (Annex II, Reg. 2023/956; EU guidance No. 5d).
// - Mark-up 10% / 20% / 30% for 2026 / 2027 / 2028 (EU guidance No. 4 worked example).
// - Benchmark 1.37 tCO2e/t, Column B, route (C) (EU CBAM benchmarks spreadsheet, Reg. 2025/2620).
// - CBAM factor 97.5% / 95% / 90% (EU guidance No. 4, Table 2-1). CSCF taken as 1.0 (preliminary).
// - Certificate price EUR 75.36 (Q1 2026).
//
// Emission factors are IPCC 2006 defaults. Real CBAM steel monitoring uses a mass balance
// under the EU Monitoring Regulation; this source-stream calculation is a demo simplification.

export type Year = 2026 | 2027 | 2028;

export const RULE_7208_INDIA = {
  cnCode: "7208",
  description: "Flat-rolled iron/non-alloy steel, hot-rolled, width >= 600 mm",
  country: "India",
  route: "C (BF/BOF)",
  defaultValue: 4.28,
  markup: { 2026: 0.1, 2027: 0.2, 2028: 0.3 } as Record<Year, number>,
  benchmarkColumnB: 1.37,
} as const;

export const CBAM_FACTOR: Record<Year, number> = { 2026: 0.975, 2027: 0.95, 2028: 0.9 };
export const CERT_PRICE_EUR = 75.36;

// tCO2 released per unit of each source stream.
export const SOURCE_STREAMS = {
  coking_coal: { label: "Coking coal", unit: "t", factor: 0.0282 * 94.6, note: "NCV 28.2 TJ/Gg × 94.6 tCO2/TJ (IPCC 2006)" },
  natural_gas: { label: "Natural gas", unit: "t", factor: 0.048 * 56.1, note: "NCV 48.0 TJ/Gg × 56.1 tCO2/TJ (IPCC 2006)" },
  limestone: { label: "Limestone (flux)", unit: "t", factor: 0.44, note: "0.440 tCO2/t CaCO3 (IPCC 2006)" },
} as const;

export type StreamKey = keyof typeof SOURCE_STREAMS;

export interface ActivityInput {
  coking_coal: number;
  natural_gas: number;
  limestone: number;
  production_t: number;
}

export function directEmissions(a: ActivityInput): number {
  return (Object.keys(SOURCE_STREAMS) as StreamKey[]).reduce(
    (sum, k) => sum + (a[k] || 0) * SOURCE_STREAMS[k].factor,
    0,
  );
}

/** Specific embedded emissions, tCO2e per tonne of product (direct only for steel). */
export function seePerTonne(a: ActivityInput): number {
  if (!a.production_t) return 0;
  return directEmissions(a) / a.production_t;
}

export function defaultWithMarkup(year: Year = 2026): number {
  return RULE_7208_INDIA.defaultValue * (1 + RULE_7208_INDIA.markup[year]);
}

/** Net CBAM cost per tonne using default values (official formula, EU guidance No. 4). */
export function costPerTonneDefault(year: Year = 2026, price = CERT_PRICE_EUR): number {
  const net = defaultWithMarkup(year) - CBAM_FACTOR[year] * RULE_7208_INDIA.benchmarkColumnB;
  return Math.max(0, net) * price;
}

/**
 * Approximate net cost per tonne with verified actual data.
 * APPROXIMATION: with actual data the EU uses process-step benchmarks (Column A) plus
 * precursors; we reuse Column B here, which is close for an integrated BF/BOF mill.
 */
export function costPerTonneActual(see: number, year: Year = 2026, price = CERT_PRICE_EUR): number {
  const net = see - CBAM_FACTOR[year] * RULE_7208_INDIA.benchmarkColumnB;
  return Math.max(0, net) * price;
}

/** Gross saving per tonne: emissions charged drop from default+markup to actual. */
export function grossSavingPerTonne(see: number, year: Year = 2026, price = CERT_PRICE_EUR): number {
  return Math.max(0, defaultWithMarkup(year) - see) * price;
}

export const PRICING = {
  currency: "eur",
  tierCapTonnes: 5000,
  tier1Cents: 60, // EUR 0.60 per verified tonne up to 5,000 t
  tier2Cents: 40, // EUR 0.40 per verified tonne after that
  commitmentCents: 500000, // EUR 5,000 annual commitment, prepaid as credit
};

/** What our own meter will bill for a number of verified tonnes (graduated tiers). */
export function serviceFeeEur(tonnes: number): number {
  const t1 = Math.min(tonnes, PRICING.tierCapTonnes);
  const t2 = Math.max(0, tonnes - PRICING.tierCapTonnes);
  return (t1 * PRICING.tier1Cents + t2 * PRICING.tier2Cents) / 100;
}

export const eur = (n: number, digits = 0) =>
  "€" + n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
