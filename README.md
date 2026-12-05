# CarbonLedger

Verifier-ready CBAM emissions data for steel exporters outside the EU (demo mill: India). **EU importers pay per verified tonne**, billed with Stripe.

Built for the Stripe "Make it Count" hackathon (Track 1: usage-based billing). Stripe sandbox only.

## The problem
Since 1 Jan 2026 the EU charges a carbon price (CBAM) on imported steel, aluminium, cement, fertilisers, hydrogen and electricity. If the foreign mill can't prove its real emissions, the EU importer must use the EU's **default value plus a mark-up**. For Indian hot-rolled steel (CN 7208) that comes to about **€254 per tonne** in 2026, and it rises every year.

Real data only counts once an **EU-accredited verifier** has checked it, and building that data is the hard part. A steel mill's carbon sits in hundreds of goods receipts, stockyard surveys, lab certificates, meter logs and production records, in mixed units and with gaps.

**CarbonLedger takes the month-end exports a mill already produces and turns them into a verifier-ready CBAM carbon mass balance:**
1. **Import** five CSV or Excel (.xlsx/.xls) exports: ERP goods receipts, stockyard survey, lab certificates, gas-meter daily totals and production log. Each file is recognised by its columns and fingerprinted with SHA-256.
   Lab certificates can also come as **PDFs**: the app extracts each PDF's text and an LLM on Groq (`openai/gpt-oss-120b`, strict JSON output) reads the certificate values, converting dry-basis carbon to as-received where needed; the mill then checks every value on screen before import. Text-based PDFs only: scanned certificates are flagged for manual entry. The PDFs are stored with their SHA-256, the confirmed values become the lab-certificate rows, and the audit log records that the mill confirmed them. Needs `GROQ_API_KEY` in `.env.local`; without it the mill types the values in.
2. **Reconcile:** consumption = receipts + opening stock − closing stock, with units normalised (t, MT, kg, Nm³).
3. **Flag what a verifier would reject:**
   - duplicate weighbridge tickets
   - kilograms typed into a tonnes field
   - an unweighed truck
   - a lot with no lab analysis
   - a gas-meter outage
   - a missing stock survey
   - meter vs supplier invoice outside ±2%
4. **Fill gaps the EU way** (Guidance No. 3 §4.10.3, conservative estimates):
   - standard value for a missing analysis
   - average load + 1σ for an unweighed truck
   - average flow + 1σ for a failed meter

   Every decision is recorded with who made it, when and why.
5. **Mass balance** (EU method for iron and steel, Guidance No. 5d): CO₂ = 44/12 × (carbon in − carbon out). Every number links back to the rows that produced it.
6. **Verify and bill:** the verifier reviews the balance and the decisions, then approves. Only then is a Stripe meter event created, and the importer pays per verified tonne.

## The trust rule
**No verifier sign-off → no meter event → no charge.**
The only code path that creates a Stripe meter event is `POST /api/shipments/:id/verify`.
- It recomputes the month and refuses if any blocking data issue is open or a cross-check fails.
- It uses an idempotent `identifier`, so a retry never bills twice.
- Once a month has a verified shipment, its data and decisions are locked.

## Stripe products used
| Product | Use |
|---|---|
| **Billing Meter** `tonnes_verified` (sum) | One event per verified shipment (platform fee basis) |
| **Billing Meter** `cbam_savings_eur` (sum) | Euros of CBAM cost the importer avoided on that shipment: (default + mark-up − verified) × tonnes × certificate price |
| **Metered, graduated tiered Price** (tonnes) | Platform fee: €0.60/t up to 5,000 t, then €0.40/t (the floor, billed even when there is no saving) |
| **Metered, graduated tiered Price** (savings, `unit_amount_decimal`) | Success fee: 10% of the first €100,000 saved per month, 6% above |
| **Subscription** (`send_invoice`, net 30) | Bills the German importer monthly, both prices on one invoice |
| **Checkout** | €5,000 annual commitment paid by card |
| **Billing Credit Grant** | Created from the Checkout payment in the webhook; drawn down by both metered prices |
| **Hosted invoice page** | Pays what the credit doesn't cover, by card |
| **Payment Link** | €1,500 one-off readiness check for a new supplier mill (shareable, e.g. by email to procurement) |
| **Invoice preview + credit balance summary** | Shows the importer what is due and what credit remains |
| **Webhooks** | `checkout.session.completed` creates the credit grant (or records a Payment Link sale); `invoice.paid` unlocks the CBAM report |

Why this pricing: the per-tonne fee alone was €0.60 on a ~€155–169 saving per tonne (about 0.4% of the value). The success fee ties our revenue to the saving we prove, the importer keeps about 88–93%, and it grows by itself as the mark-up rises (10% → 20% → 30% in 2026–2028). Verified at 1,000 t and €154,790 saved, Stripe bills €600 + €10,000 + €3,287.40 = €13,887.40.

## Run it locally
Requirements: Node 20+, the [Stripe CLI](https://github.com/stripe/stripe-cli/releases/latest), a Stripe **sandbox** account.

```bash
npm install
cp .env.example .env.local        # Windows: copy .env.example .env.local
# put your sk_test_... key in .env.local
npm run setup                     # creates meter, price, customer, subscription + demo data
```

In a second terminal:

```bash
# npm run webhooks uses the key from .env.local, so the CLI always listens to the same sandbox as the app
npm run webhooks                  # stripe listen --api-key <your key> --events <the 5 events we handle> --forward-to localhost:3000/api/webhook
# copy the whsec_... it prints into STRIPE_WEBHOOK_SECRET in .env.local
```

Then start the app **and** the Stripe listener together (recommended, so webhooks never silently stop):

```bash
npm run demo                      # = npm run dev + npm run webhooks, in one terminal
```

Screens:
- `/mill`: import data packs, resolve issues, view the mass balance
- `/verifier`: review and approve
- `/importer`: savings, invoice, payments and receipts
- `/provider`: our view (cash collected, Stripe fee, net settled, balance)

Sample exports (all demo data) are in `sample-data/`; regenerate them with `npm run sample-data`. Excel copies of December are in `sample-data/2026-12-excel/`; `npx tsx scripts/check-excel.ts sample-data/2026-12-excel` re-creates them and checks that Excel and CSV import identically. December lab certificates as PDFs are in `sample-data/2026-12-pdf/` (upload them with the other four December CSVs); `npx tsx scripts/check-pdf-certs.ts` checks the confirmed-PDF import path without calling Groq.

Start the demo over at any time with `npm run setup -- --reset`. This creates a fresh importer and subscription in Stripe.

## Demo script (4 minutes)
1. **Overview:** EU default 4.71 t CO₂e/t (€254/t) versus this mill's mass balance (about 2.65 t/t).
2. **Mill:**
   - Upload the five December exports from `sample-data/2026-12/`. **5 issues** appear, and the gas meter is −9.4% against the supplier invoice.
   - Resolve them one by one: exclude the duplicate, correct kg→t, estimate the unweighed truck, use the conservative carbon value for the PCI lot, fill the meter gap.
   - The month turns **Ready**, the meter check goes to +0.5%, and the result is 2.686 t/t.
   - Click "Coking coal" to show the source rows and the lab certificates behind the number.
3. **Verifier:**
   - **KS-2202** (October): blocked, because the coking-coal stock survey is missing and consumption can't be determined. Reject it. Nothing is billed.
   - **KS-2201** (November): review the mill's two decisions, then approve. A meter event for 1,000 t goes to Stripe.
4. **Importer:**
   - Pay €5,000 with test card `4242 4242 4242 4242`. Watch `checkout.session.completed` and the credit grant arrive in the webhook panel.
   - The invoice preview shows 1,000 t × €0.60 = €600, covered by credit.
   - **Close billing period now (demo):** the invoice is finalised, `invoice.paid` arrives and the CBAM report unlocks.
5. **Pitch:** €0.60 per tonne for about €155 per tonne saved (4.71 → 2.65 t/t at €75.36).

## Accounts and roles
Everyone starts on **Home** and signs in, or registers. Passwords are hashed with bcrypt (bcryptjs); the session is a random token in an HTTP-only cookie (the database keeps only its SHA-256), valid 7 days.

| Role | Sees | Can |
|---|---|---|
| Mill | its own mill: ERP connection and sync, months, issues, files, its shipments | connect the ERP, upload, resolve issues, submit shipments to an importer |
| Verifier | only the mills an admin assigned to it | approve or reject those mills' shipments |
| Importer | its own shipments, savings, invoices, payments, report | pay the commitment, see invoices |
| Admin | Revenue (all importers, Stripe fees, balance) and Team (verifier assignments) | assign mills to verifiers |

- Enforced on the server: each page checks the role (`src/lib/pageGuard.ts`), and every API route checks the role and limits queries to the user's own mill, importer or assigned mills (`src/lib/auth.ts`).
- Registering creates a new mill or importer owned by that person (an importer also gets its Stripe customer and subscription); a new verifier sees nothing until assigned. Admins come from setup only.
- `npm run setup` creates demo log-ins (two mills, two importers, two verifiers, one admin) with random passwords, printed once and saved to `data/demo-accounts.txt`.
- `npx tsx scripts/rbac-check.ts` signs in as every demo account and checks each sees only its own data and is refused everything else.
- Light / Dark / System theme switch in the top bar (remembered per browser), Stripe-style colours.

## Where the mill's data comes from
The Mill screen asks first: **Upload files**, **Odoo**, **Tally** or **SAP S/4HANA**.
- **Odoo (19+):** the mill enters its Odoo address and database, opens its own Odoo to create an API key, and pastes it. CarbonLedger tests the key before saving and never sends it back to the browser. Odoo can't act as a login provider for other apps, so an API key is the standard way in.
- **Tally:** TallyPrime's HTTP server (port 9000) plus a list mapping Tally stock items to material codes (`Tally item name = CODE`).
- **SAP S/4HANA:** SAP's standard OData APIs (`API_MATERIAL_DOCUMENT_SRV`, `API_PHYSICAL_INVENTORY_DOC_SRV`, optionally `API_BUSINESS_PARTNER` for supplier names) with a communication user, or an API key for SAP's API sandbox. Goods receipts = movement type 101 with a supplier (weighbridge ticket in the header's reference document), production = 101 against a production order, coal tar sold = 601, month-end stock = physical inventory counts on the last day of each month. Cancelled postings, deleted and recounted count lines are ignored. The mill maps SAP material numbers to material codes once.
- **Monthly sync, automatic:** on the mill's sync day (default day 5) the server pulls last month from the connected ERP by itself (hourly check, `src/instrumentation.ts`; on a hosted setup a cron can call `POST /api/cron/sync` with `Authorization: Bearer $CRON_SECRET`). The Mill screen then shows what was found, and the mill adds the two files the ERP doesn't hold (lab certificates, gas-meter daily totals) to import the month. No data yet or ERP unreachable: retried daily, with **Check now**. Login refused or settings wrong: **Reconnect Odoo/Tally/SAP**, and automatic sync pauses until then. Not in by day 10: a warning. **Sync now** and **Upload files instead** always stay available. A request that gets no answer in 2 minutes counts as unreachable.
- **Credentials** (API keys, passwords) are stored encrypted with AES-256-GCM; set `CL_SECRET_KEY` (32 random bytes, base64) in `.env.local`. `CRON_SECRET` protects the cron endpoint. `npx tsx scripts/poc-erp/autosync-check.ts` checks the whole automatic flow against the simulated Odoo, Tally and SAP.
- Code: `src/lib/connectors/` (Odoo JSON-2 API, Tally XML), `src/components/DataSource.tsx`, `/api/connection`, `/api/connection/sync`.
- Try it: `scripts/poc-erp/` has a real Odoo in Docker (`odoo/docker-compose.yml`, seeded by `odoo/seed.py`), a simulated Tally (`npx tsx scripts/poc-erp/serve-tally.ts 2026-08`), a loader for a real TallyPrime company (`npx tsx scripts/poc-erp/tally/load.ts 2026-08 --educational`; educational mode only accepts the 1st, 2nd and 31st, so vouchers are moved to those days), offline checks (`npx tsx scripts/poc-erp/check.ts`) and an end-to-end run to Stripe (`run.ts`). SAP: a simulated S/4HANA with the demo month (`npx tsx scripts/poc-erp/serve-sap.ts 2026-07`, same JSON as SAP's sandbox) and a check against SAP's real API sandbox (`SAP_SANDBOX_API_KEY=... npx tsx scripts/poc-erp/sap/sandbox-check.ts`, free key from api.sap.com).
- Not yet: SAP Business One, a program at the mill for Tally when CarbonLedger is hosted outside the mill's network, "Sign in with SAP" (OAuth), email alerts, and limiting which addresses the server will call (needed before hosting for many mills).

## AI assistance: the AI suggests, a person confirms, code does the maths
All three use Groq (`openai/gpt-oss-120b`, strict JSON) through `src/lib/ai/groq.ts`, need `GROQ_API_KEY`, and never compute an emissions number or decide anything on their own.
- **Lab certificate PDFs** (`src/lib/datapack/pdfcert.ts`): the AI copies the printed values; the dry→as-received conversion is done in code; the mill confirms every value.
- **Item mapping for Tally / SAP** (`src/lib/ai/mapItems.ts`, `/api/connection/suggest-items`): reads the items the ERP actually used in the last six closed months (Tally vouchers; SAP material documents + `API_PRODUCT_SRV` descriptions) and suggests a material code per item. Code overrules the AI where the unit or movement doesn't fit (e.g. "NATGAS" for an item counted in tonnes, "HRC" for something never produced) and flags a product mapped twice. The mill reviews each line; nothing is saved until the connection is tested.
- **Verifier notes on data issues** (`src/lib/ai/draftNote.ts`, `/api/datapacks/[month]/draft-note`): code works out the facts (the receipt, the loads or days behind an estimate, the substitute value, the legal basis); the AI only words the note. A guard rejects any draft containing a number that isn't in those facts. The mill edits or approves it, and the verifier sees that it was AI-drafted (`resolutions.note_source`).
- Check: `node --env-file=.env.local --import tsx scripts/check-ai.ts` (offline checks always; live AI checks if the key is set).

## How the numbers are calculated
- `src/lib/cbam.ts` holds every constant, with its source.
- **Default value:** depends on the mill's country, set on the Mill screen. CN 7208, route BF/BOF: India **4.28**, China 3.187, Türkiye 2.428, South Korea 2.118, and 21 more in `DEFAULTS_7208` (EU default values, Reg. 2025/2621 as corrected by 2026/1740). Route (E) countries and sanctioned origins (Russia, Iran) are left out. The country locks once a shipment is verified.
- **Low-default countries save little or nothing:** if the mill's actual emissions are above the country's default + mark-up (e.g. US 1.54 t/t in 2026), the saving is €0.
- **Mark-up:** +10% / +20% / +30% in 2026 / 2027 / 2028.
- **Benchmark:** 1.37 (Column B, Reg. 2025/2620).
- **CBAM factor:** 97.5% / 95% / 90%. Certificate price €75.36 (Q1 2026).
- **Steel counts direct emissions only** (Annex II of the CBAM Regulation). Electricity is not counted.
- **Cost with default values** = (default × (1 + mark-up) − CBAM factor × benchmark) × price. This is the formula in EU Guidance No. 4.
- **Mill emissions:** carbon mass balance in `src/lib/datapack/engine.ts`.
- **Simplifications** (be upfront about these in the pitch):
  - **Plant data is synthetic** (`src/lib/datapack/generate.ts`, labelled DEMO). Carbon contents are plausible ranges, not measurements.
  - **The mass balance is at installation level.** All emissions are attributed to hot-rolled coil. Per-process attribution (sinter → BF → BOF → rolling) and the EU's waste-gas rules are not modelled.
  - **Data comes in as CSV and Excel exports,** with no live ERP or historian connection.
  - **The "verified cost" reuses the Column B benchmark.** With actual data the EU uses process-step benchmarks.
  - **Real verification is done yearly for each installation.** The demo signs off per shipment against that month's data.
- **Company names are fictional.**

## Sources
- EU default values spreadsheet: https://taxation-customs.ec.europa.eu/document/download/1c05d211-80cb-4aaa-8ef0-e08005a95d7e_en?filename=DV%20correcting%20act_final%20update_06.08.xlsx
- EU CBAM benchmarks spreadsheet: https://taxation-customs.ec.europa.eu/document/download/9877523c-2a02-4926-a211-aefae7cf6d0d_en?filename=CBAM%20Benchmarks_20260206.xlsx
- Guidance No. 4 (free allocation adjustment, CBAM factor, mark-up example): https://taxation-customs.ec.europa.eu/document/download/3aa2c730-4f1b-4524-8f71-d9cfe4880ac7_en?filename=Guidance%20No.%204%20-%20CBAM%20calculation%20of%20the%20free%20allocation%20adjustment%20to%20the%20number%20of%20CBAM%20certificates%20to%20be%20surrendered.pdf
- Guidance No. 1 (roles, data flow, verification): https://taxation-customs.ec.europa.eu/system/files/2026-08/Guidance%20No.%201%20-%20Introduction%20to%20CBAM%20concepts.pdf
- Guidance No. 2 (non-EU operators: monitoring plan, purchase records + stock, lab analyses): https://taxation-customs.ec.europa.eu/document/download/91e1056c-4524-4705-aaa7-e25c1439a87a_en?filename=Guidance%20No.%202%20-%20Quick%20guide%20for%20non-EU%20operators%20on%20CBAM%20implementation.pdf
- Guidance No. 3 (calculation methods; §4.10.3 conservative data-gap filling): https://taxation-customs.ec.europa.eu/document/download/29b9eec7-1a4b-4eb6-ab85-96a0c9e35fd0_en?filename=Guidance%20No.%203%20-%20CBAM%20methods%20for%20the%20calculation%20of%20emissions%20embedded%20in%20goods.pdf
- Implementing Regulation (EU) 2025/2547 (calculation methods; Annex II A.2(5): data gaps filled with conservative estimates; A.5: monitoring plan contents; B.4.1: purchases ± stock): https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202502547
- Implementing Regulation (EU) 2025/2546 (verification principles: 5% materiality, site-visit rules, verification report contents): https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=OJ:L_202502546
- Delegated Regulation (EU) 2025/2551 (accreditation and verification; Annex II §2.3 what the operator gives the verifier, §2.9 tracing data to primary sources, §2.13 site visits): https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202502551
- Guidance No. 5d (iron and steel: mass balance method): https://taxation-customs.ec.europa.eu/document/download/3eb64513-8255-4c71-875a-bd0a8c7ff772_en?filename=Guidance%20No.%205d%20-%20Sector-specific%20guidance%20document%20on%20iron%20and%20steel.pdf

## Project layout
```
scripts/setup.ts              Stripe objects + demo seed (npm run setup)
scripts/generate-sample.ts    writes sample-data/ (npm run sample-data)
src/lib/cbam.ts               CBAM cost constants (sourced)
src/lib/datapack/             parse exports, detect issues, mass balance, storage
src/lib/db.ts                 SQLite schema (data/carbonledger.db, gitignored)
src/app/api/...               datapacks, resolve, shipments, verify/reject, checkout, webhook, invoices, payments
src/app/{mill,verifier,importer,provider}/page.tsx   role screens
src/components/MonthDetail.tsx  shared month view (issues, checks, mass balance, sources)
```
