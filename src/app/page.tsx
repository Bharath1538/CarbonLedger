import Link from "next/link";
import AuthPanel from "@/components/AuthPanel";
import { PageHead, Stat, money, t } from "@/components/ui";
import { currentUser, HOME_FOR } from "@/lib/auth";
import { costPerTonneDefault, DEFAULTS_7208, defaultWithMarkup, ruleFor } from "@/lib/cbam";
import { EU_COUNTRIES } from "@/lib/importerBilling";

export const dynamic = "force-dynamic";

const STEPS = [
  ["Mill", "Connects its ERP (Odoo, Tally, SAP) or uploads its month-end exports. We flag data gaps and build the carbon mass balance."],
  ["Verifier", "Traces each number to the source rows and reviews the mill's gap-filling decisions. Can't approve while an issue is open."],
  ["Stripe meter", "Approval sends a verified-tonnes meter event. Rejection sends nothing."],
  ["Importer", "Prepays a €5,000 commitment by card. Verified tonnes draw down that credit on the invoice."],
];

// Home: what CarbonLedger does, and the way in (sign in / register). Everything else needs an account.
export default async function Home({ searchParams }: { searchParams: Promise<{ register?: string }> }) {
  const user = await currentUser();
  const { register } = await searchParams;
  const india = ruleFor("IN");
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
      <div className="flex min-w-0 flex-col gap-6">
        <PageHead eyebrow="EU CBAM · definitive period since 1 Jan 2026" title="Verified carbon data for imported steel, billed per tonne">
          When a non-EU steel mill can&apos;t prove its real emissions, its EU buyer pays CBAM on the EU&apos;s default value plus a mark-up.
          CarbonLedger turns the mill&apos;s records into verifier-ready data. The importer pays only for tonnes an accredited verifier has signed off.
        </PageHead>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Stat label={`EU default, ${india.country} CN 7208`} value={`${t(india.defaultValue, 2)} t`} sub={`${t(defaultWithMarkup("IN", 2026), 2)} t CO₂e/t with the 2026 mark-up`} />
          <Stat label="CBAM cost on defaults" value={`${money(costPerTonneDefault("IN", 2026))}/t`} sub="2026, India, after free allocation" />
          <Stat label="Our fee" value="€0.60/t" sub="per verified tonne, €0.40 above 5,000 t" />
        </div>
        <section className="card p-5">
          <h2 className="font-display text-lg font-semibold">How it works</h2>
          <ol className="mt-3 grid gap-3 sm:grid-cols-2">
            {STEPS.map(([h, p], i) => (
              <li key={h} className="flex min-w-0 flex-col gap-1 rounded-lg bg-chip p-3">
                <span className="text-xs font-semibold text-accent">Step {i + 1}</span>
                <b className="font-display">{h}</b>
                <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">{p}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-sm text-muted">No sign-off, no charge: the meter only counts data an accredited verifier has checked.</p>
        </section>
        <p className="text-xs text-muted">Sandbox: Stripe test mode, demo company names and plant data are fictional.</p>
      </div>
      {user ? (
        <section className="card order-first flex flex-col gap-3 p-6 lg:order-none">
          <h2 className="font-display text-lg font-semibold">Welcome back, {user.name}</h2>
          <p className="text-sm text-ink-2">You&apos;re signed in as {user.email}.</p>
          <Link href={HOME_FOR[user.role]} className="btn justify-center">Go to your workspace</Link>
        </section>
      ) : (
        <div className="order-first lg:order-none"><AuthPanel startOn={register ? "register" : "signin"}
          millCountries={Object.entries(DEFAULTS_7208).map(([code, c]) => ({ code, name: c.name })).sort((a, b) => a.name.localeCompare(b.name))}
          euCountries={Object.entries(EU_COUNTRIES).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name))} /></div>
      )}
    </div>
  );
}
