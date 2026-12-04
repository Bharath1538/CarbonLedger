// Stands in for TallyPrime's HTTP server (port 9000) so the Mill screen's Tally connection can be tried.
//   npx tsx scripts/poc-erp/serve-tally.ts 2026-08
// Company name to enter on the Mill screen: "Kaveri Steel Ltd [DEMO]". ALL DATA IS DEMO DATA.
import { startMockTally, TALLY_COMPANY } from "./mocks";

const month = process.argv[2] ?? "2026-08";
const port = Number(process.env.PORT ?? 9000);
startMockTally(month, port).then(({ url }) => {
  console.log(`Simulated TallyPrime at ${url}, company "${TALLY_COMPANY}", holding ${month} (Ctrl+C to stop)`);
});
