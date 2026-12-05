// Checks for the two AI suggestions (ALL DATA IS DEMO DATA).
//   Offline (always):  item discovery from the simulated Tally and SAP, code checks, the number guard.
//   Live (if GROQ_API_KEY is set): AI item codes vs the known mapping, and AI notes for December's issues.
//   node --env-file=.env.local --import tsx scripts/check-ai.ts
import assert from "node:assert/strict";
import { startMockSap, startMockTally, SAP_PASSWORD, SAP_PLANT, SAP_USER, TALLY_COMPANY, TALLY_ITEMS, SAP_ITEMS } from "./poc-erp/mocks";
import { discoverTallyItems } from "../src/lib/connectors/tally";
import { discoverSapItems } from "../src/lib/connectors/sap";
import { lastEndedMonths } from "../src/lib/connectors/common";
import { checkSuggestion, suggestItemCodes } from "../src/lib/ai/mapItems";
import { draftIssueNote, issueFacts, unsupportedNumbers } from "../src/lib/ai/draftNote";
import { generatePack } from "../src/lib/datapack/generate";
import { parsePack } from "../src/lib/datapack/parse";
import { detectIssues } from "../src/lib/datapack/engine";

const { from, to } = lastEndedMonths(6);
const month = to.slice(0, 7); // a month inside the discovery window

async function main() {
  // ---- offline
  const tally = await startMockTally(month);
  const sap = await startMockSap(month);
  try {
    const tItems = await discoverTallyItems({ url: tally.url, company: TALLY_COMPANY }, from, to);
    for (const name of Object.keys(TALLY_ITEMS)) assert.ok(tItems.some((i) => i.key === name), `Tally item ${name} discovered`);
    assert.ok(tItems.some((i) => i.key === "Office Stationery"), "non-production item is listed too");
    const coal = tItems.find((i) => i.key === "Coking Coal - Imported")!;
    assert.deepEqual(coal.seenIn.sort(), ["received from supplier", "stock count"]);

    const sapCfg = { url: `${sap.url}/sap/opu/odata/sap`, plant: SAP_PLANT, auth: { user: SAP_USER, password: SAP_PASSWORD } };
    const sItems = await discoverSapItems(sapCfg, from, to);
    for (const no of Object.keys(SAP_ITEMS)) assert.ok(sItems.some((i) => i.key === no), `SAP material ${no} discovered`);
    assert.equal(sItems.find((i) => i.key === "100000101")?.label, "COKING COAL HCC IMPORTED", "description from API_PRODUCT_SRV");
    assert.ok(!sItems.some((i) => i.seenIn.includes("movement type 102")), "cancelled posting and its reversal left out");
    console.log(`Discovery: Tally ${tItems.length} items, SAP ${sItems.length} materials (${from} to ${to})`);

    // Code checks overrule a wrong suggestion.
    assert.match(checkSuggestion(coal, "NATGAS"), /not a gas volume/);
    assert.match(checkSuggestion(coal, "HRC"), /made on site/);
    assert.equal(checkSuggestion(coal, "COKCOAL"), "");

    // Number guard.
    const facts = ["Substitute used: average + 1 standard deviation = 25.73 t", "Receipt: 5000412080, ticket WB-50811, posted 2026-12-05"];
    assert.deepEqual(unsupportedNumbers("We used 25.73 t for 5000412080 (WB-50811).", facts), []);
    assert.deepEqual(unsupportedNumbers("We used 25.7 t.", facts), [], "rounding of a known number is allowed");
    assert.deepEqual(unsupportedNumbers("We used 26.40 t.", facts), ["26.40"]);
    console.log("Offline checks: OK");

    if (!process.env.GROQ_API_KEY) { console.log("GROQ_API_KEY not set: live AI checks skipped."); return; }

    // ---- live: item codes
    for (const [erp, items, truth] of [["Tally", tItems, TALLY_ITEMS], ["SAP", sItems, SAP_ITEMS]] as const) {
      const out = await suggestItemCodes(erp, items);
      const right = out.filter((s) => (truth as Record<string, string>)[s.key] === (s.code ?? undefined) || (!(s.key in truth) && !s.code));
      console.log(`\n${erp}: ${right.length}/${out.length} suggestions match the known mapping`);
      for (const s of out) {
        const want = (truth as Record<string, string>)[s.key] ?? "none";
        console.log(`  ${s.code === (want === "none" ? null : want) ? "ok " : "XX "} ${s.label.padEnd(28)} -> ${(s.code ?? "none").padEnd(9)} [${s.confidence}] ${s.warning ? `CHECK: ${s.warning}` : ""}`);
      }
    }
  } finally {
    await tally.close();
    await sap.close();
  }

  // ---- live: notes for the December issues
  const files = generatePack("2026-12", "dec");
  const pack = parsePack(files);
  for (const issue of detectIssues(pack).filter((i) => i.actions.length)) {
    const action = issue.actions[0].id;
    try {
      const { note } = await draftIssueNote(pack, issue.key, action);
      const bad = unsupportedNumbers(note, issueFacts(pack, issue, action));
      console.log(`\n[${issue.code}] ${issue.title}\n  -> ${note} (${note.length} chars${bad.length ? `, UNSUPPORTED ${bad.join(",")}` : ""})`);
    } catch (err) {
      console.log(`\n[${issue.code}] ${issue.title}\n  -> no draft: ${(err as Error).message}`);
    }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
