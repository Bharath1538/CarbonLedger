// CBAM calculator for the demo product: hot-rolled flat steel (CN 7208), integrated BF/BOF mills.
//
// Every constant below comes from a public source. See README "Sources" for links.
// - Default values per country, CN 7208: EU default values spreadsheet "DV correcting act_final update_06.08"
//   (Implementing Reg. 2025/2621 as corrected by 2026/1740; only the regulation is legally binding).
// - Steel counts DIRECT emissions only (Annex II, Reg. 2023/956; EU guidance No. 5d).
// - Mark-up 10% / 20% / 30% for 2026 / 2027 / 2028 (EU guidance No. 4 worked example).
// - Benchmark 1.37 tCO2e/t, Column B, route (C) (EU CBAM benchmarks spreadsheet, Reg. 2025/2620).
// - CBAM factor 97.5% / 95% / 90% (EU guidance No. 4, Table 2-1). CSCF taken as 1.0 (preliminary).
// - Certificate price EUR 75.36 (Q1 2026).
//
// The mill's actual emissions come from the carbon mass balance in src/lib/datapack/engine.ts.

export type Year = 2026 | 2027 | 2028;

export const RULE_7208 = {
  cnCode: "7208",
  description: "Flat-rolled iron/non-alloy steel, hot-rolled, width >= 600 mm",
  route: "C (BF/BOF)",
  markup: { 2026: 0.1, 2027: 0.2, 2028: 0.3 } as Record<Year, number>,
  benchmarkColumnB: 1.37,
} as const;

/**
 * EU default value (direct, tCO2e/t) for CN 7208, keyed by ISO country code.
 * Only countries whose default uses route (C) BF/BOF, the route our mass balance models;
 * route (E) countries (e.g. Thailand) and sanctioned origins (Russia, Iran) are left out.
 * XX = the EU's "Other Countries and Territories" value, for origins without their own row.
 */
export const DEFAULTS_7208: Record<string, { name: string; value: number }> = {
  DZ: { name: "Algeria", value: 3.0 },
  AR: { name: "Argentina", value: 2.59 },
  AU: { name: "Australia", value: 2.97 },
  BA: { name: "Bosnia and Herzegovina", value: 2.29 },
  BR: { name: "Brazil", value: 1.62 },
  CA: { name: "Canada", value: 1.43 },
  CL: { name: "Chile", value: 2.05 },
  CN: { name: "China", value: 3.187 },
  CO: { name: "Colombia", value: 2.56 },
  IN: { name: "India", value: 4.28 },
  ID: { name: "Indonesia", value: 8.23 },
  JP: { name: "Japan", value: 2.1 },
  KZ: { name: "Kazakhstan", value: 5.29 },
  KR: { name: "South Korea", value: 2.118 },
  MX: { name: "Mexico", value: 2.75 },
  NZ: { name: "New Zealand", value: 2.42 },
  RS: { name: "Serbia", value: 2.41 },
  ZA: { name: "South Africa", value: 4.14 },
  TW: { name: "Taiwan", value: 2.31 },
  TR: { name: "Türkiye", value: 2.428 },
  UA: { name: "Ukraine", value: 2.483 },
  GB: { name: "United Kingdom", value: 2.42 },
  US: { name: "United States", value: 1.4 },
  VN: { name: "Viet Nam", value: 2.35 },
  XX: { name: "Other countries", value: 4.049 },
};

/** The CN 7208 rule for one origin country. Throws on an unknown code so a bad value never prices silently. */
export function ruleFor(country: string) {
  const d = DEFAULTS_7208[country];
  if (!d) throw new Error(`No CN 7208 default value for country "${country}"`);
  return { ...RULE_7208, countryCode: country, country: d.name, defaultValue: d.value };
}

export const CBAM_FACTOR: Record<Year, number> = { 2026: 0.975, 2027: 0.95, 2028: 0.9 };
export const CERT_PRICE_EUR = 75.36;

export function defaultWithMarkup(country: string, year: Year = 2026): number {
  return ruleFor(country).defaultValue * (1 + RULE_7208.markup[year]);
}

/** Net CBAM cost per tonne using default values (official formula, EU guidance No. 4). */
export function costPerTonneDefault(country: string, year: Year = 2026, price = CERT_PRICE_EUR): number {
  const net = defaultWithMarkup(country, year) - CBAM_FACTOR[year] * RULE_7208.benchmarkColumnB;
  return Math.max(0, net) * price;
}

/**
 * Approximate net cost per tonne with verified actual data.
 * APPROXIMATION: with actual data the EU uses process-step benchmarks (Column A) plus
 * precursors; we reuse Column B here, which is close for an integrated BF/BOF mill.
 */
export function costPerTonneActual(see: number, year: Year = 2026, price = CERT_PRICE_EUR): number {
  const net = see - CBAM_FACTOR[year] * RULE_7208.benchmarkColumnB;
  return Math.max(0, net) * price;
}

/** Gross saving per tonne: emissions charged drop from default+markup to actual (0 if actual is higher). */
export function grossSavingPerTonne(see: number, country: string, year: Year = 2026, price = CERT_PRICE_EUR): number {
  return Math.max(0, defaultWithMarkup(country, year) - see) * price;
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

/**
 * Success fee: a share of the CBAM cost the importer avoids because verified data replaced the default
 * (+ mark-up). Billed per billing period through a second meter (whole euros saved), graduated:
 * 10% of the first EUR 100,000 saved in the period, 6% above. No saving -> no success fee; the
 * per-tonne platform fee above is the floor that pays for the work either way.
 */
export const SUCCESS_FEE = {
  tierCapEur: 100_000,
  tier1Pct: 10,
  tier2Pct: 6,
  onboardingCents: 150_000, // EUR 1,500 one-off: readiness check of a new supplier mill (Payment Link)
};
export function successFeeEur(savingsEur: number): number {
  const s1 = Math.min(savingsEur, SUCCESS_FEE.tierCapEur);
  const s2 = Math.max(0, savingsEur - SUCCESS_FEE.tierCapEur);
  return (s1 * SUCCESS_FEE.tier1Pct + s2 * SUCCESS_FEE.tier2Pct) / 100;
}
/** Everything we bill for one period's verified tonnes and savings. */
export const totalFeeEur = (tonnes: number, savingsEur: number) => serviceFeeEur(tonnes) + successFeeEur(savingsEur);

export const eur = (n: number, digits = 0) =>
  "€" + n.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
