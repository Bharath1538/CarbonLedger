// Stands in for an SAP S/4HANA system (same OData JSON as SAP's API sandbox) so the Mill screen's SAP
// connection can be tried end to end.   npx tsx scripts/poc-erp/serve-sap.ts 2026-07
// On the Mill screen: address http://localhost:4004/sap/opu/odata/sap, plant 1710, "Sign in with SAP" or communication user
// below. ALL DATA IS DEMO DATA.
import { SAP_CLIENT_ID, SAP_CLIENT_SECRET, SAP_PASSWORD, SAP_PLANT, SAP_USER, startMockSap } from "./mocks";

const month = process.argv[2] ?? "2026-07";
const port = Number(process.env.PORT ?? 4004);
startMockSap(month, port).then(({ url }) => {
  console.log(`Simulated SAP S/4HANA at ${url}/sap/opu/odata/sap (plant ${SAP_PLANT}, user ${SAP_USER} / ${SAP_PASSWORD}), holding ${month}`);
  console.log(`Sign in with SAP: OAuth client ${SAP_CLIENT_ID} / ${SAP_CLIENT_SECRET}; log in on the SAP page as ${SAP_USER} / ${SAP_PASSWORD}`);
});
