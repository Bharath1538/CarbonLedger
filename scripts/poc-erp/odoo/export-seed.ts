// Writes one demo month (the same generator the app uses) for scripts/poc-erp/odoo/seed.py to load into real Odoo.
//   npx tsx scripts/poc-erp/odoo/export-seed.ts 2026-09
// The month must be in the past: Odoo answers "stock as of a date" from move history only for past dates.
import fs from "node:fs";
import path from "node:path";
import { seed } from "../mocks";

const month = process.argv[2] ?? "2026-09";
if (!/^\d{4}-\d{2}$/.test(month) || `${month}-31` >= new Date().toISOString().slice(0, 10)) {
  console.error("Give a past month as YYYY-MM, e.g. 2026-09");
  process.exit(1);
}
const dir = path.join(process.cwd(), "data", "odoo-seed");
fs.mkdirSync(dir, { recursive: true });
const { files } = seed(month);
for (const kind of ["goods_receipts", "stock_statement", "production_log"] as const) fs.writeFileSync(path.join(dir, `${kind}.csv`), files[kind]);
fs.writeFileSync(path.join(dir, "month.txt"), month);
console.log(`Seed for ${month} written to ${dir}`);
