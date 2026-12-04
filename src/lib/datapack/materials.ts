// Material master for an integrated BF/BOF steel plant (Kaveri Steel, demo).
//
// Steel under CBAM uses a carbon MASS BALANCE: CO2 = 44/12 × (carbon in − carbon out)
// (EU Guidance No. 5d, "mass balance method ... complete balance of the amount of carbon").
// Quantities come from purchase records + stock measurement, or from meters; carbon contents
// come from laboratory analyses (EU Guidance No. 2, section 3).

export type MaterialRole = "input" | "output" | "no-carbon";
export type CarbonBasis = "pct" | "kgC_per_Nm3";

export interface Material {
  code: string;
  name: string;
  role: MaterialRole;
  unit: "t" | "Nm3";
  /** How the quantity is determined (shown to the verifier). */
  quantitySource: string;
  /** How the carbon content is determined. */
  carbonSource: string;
  basis: CarbonBasis;
  /** Lab certificates per delivered lot (true) or one monthly composite (false). */
  certPerLot: boolean;
}

export const MATERIALS: Material[] = [
  { code: "COKCOAL", name: "Coking coal (imported)", role: "input", unit: "t", basis: "pct", certPerLot: true,
    quantitySource: "Rail-rake receipts + stockyard survey", carbonSource: "Lab analysis per vessel lot (as received)" },
  { code: "PCICOAL", name: "PCI coal", role: "input", unit: "t", basis: "pct", certPerLot: true,
    quantitySource: "Rail-rake receipts + stockyard survey", carbonSource: "Lab analysis per lot (as received)" },
  { code: "COKEPUR", name: "Purchased coke", role: "input", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Truck receipts (weighbridge) + stock", carbonSource: "Monthly composite lab analysis" },
  { code: "NATGAS", name: "Natural gas", role: "input", unit: "Nm3", basis: "kgC_per_Nm3", certPerLot: false,
    quantitySource: "Fiscal flow meter NG-MAIN-01 (daily totals), cross-checked with supplier invoice", carbonSource: "Supplier gas analysis (kg C per Nm³)" },
  { code: "LIMEST", name: "Limestone (flux)", role: "input", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Truck receipts (weighbridge) + stock", carbonSource: "Monthly composite lab analysis" },
  { code: "DOLO", name: "Dolomite (flux)", role: "input", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Truck receipts (weighbridge) + stock", carbonSource: "Monthly composite lab analysis" },
  { code: "SCRAP", name: "Steel scrap", role: "input", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Truck receipts (weighbridge) + stock", carbonSource: "Monthly composite analysis" },
  { code: "IRONORE", name: "Iron ore fines", role: "no-carbon", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Rail-rake receipts", carbonSource: "Carbon-free input; listed for completeness" },
  { code: "HRC", name: "Hot-rolled coil, CN 7208 (product)", role: "output", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Production log (daily dispatch-ready coil)", carbonSource: "Monthly QC average carbon in steel" },
  { code: "TAR", name: "Coal tar sold (by-product)", role: "output", unit: "t", basis: "pct", certPerLot: false,
    quantitySource: "Production log (tar sales)", carbonSource: "Monthly composite lab analysis" },
];

export const MATERIAL = Object.fromEntries(MATERIALS.map((m) => [m.code, m])) as Record<string, Material>;

/** Carbon (t C) per unit of material for a certificate value. */
export function carbonPerUnit(value: number, basis: CarbonBasis): number {
  return basis === "pct" ? value / 100 : value / 1000; // kg C/Nm3 -> t C/Nm3
}

export const CO2_PER_C = 44 / 12;
