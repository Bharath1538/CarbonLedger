/**
 * Writes the synthetic month-end data packs to sample-data/ (all DEMO data).
 *   npm run sample-data
 * sample-data/2026-12/ is the pack uploaded live in the demo (it contains 5 data problems).
 */
import fs from "node:fs";
import path from "node:path";
import { generatePack, type Scenario } from "../src/lib/datapack/generate";

const packs: [string, Scenario][] = [["2026-10", "oct"], ["2026-11", "nov"], ["2026-12", "dec"]];
for (const [month, scenario] of packs) {
  const dir = path.join(process.cwd(), "sample-data", month);
  fs.mkdirSync(dir, { recursive: true });
  for (const [kind, csv] of Object.entries(generatePack(month, scenario))) {
    fs.writeFileSync(path.join(dir, `kaveri_${kind}_${month}.csv`), csv);
  }
  console.log(`sample-data/${month}: 5 files (${scenario})`);
}
