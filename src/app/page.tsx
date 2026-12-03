"use client";

import Link from "next/link";
import { useAppState } from "@/components/useAppState";
import { PageHead, Stat, SetupNeeded, money, t } from "@/components/ui";

export default function Overview() {
  const { state } = useAppState();
  if (state && !state.ready) return <SetupNeeded />;
  const r = state?.rule;
  const nov = state?.activity.find((a) => a.month === "2026-11");

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="EU CBAM · definitive period since 1 Jan 2026" title="Verified carbon data for Indian steel, billed per tonne">
        When an Indian mill can&apos;t prove its real emissions, its EU buyer pays CBAM on the EU&apos;s default value plus a mark-up.
        CarbonLedger turns the mill&apos;s bills and meter readings into verifier-ready data. The importer pays us only for tonnes an accredited verifier has signed off.
      </PageHead>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="EU default, India CN 7208" value={r ? `${t(r.defaultValue, 2)} t` : "…"} sub={r ? `${t(r.default_with_markup_2026, 2)} t with 2026 mark-up (+10%)` : ""} />
        <Stat label="CBAM cost on defaults" value={r ? `${money(r.cost_per_tonne_default_2026)}/t` : "…"} sub="2026, after free-allocation deduction" />
        <Stat label="This mill, verified data" value={nov ? `${t(nov.see, 2)} t` : "…"} sub="CO₂e per tonne, direct emissions only" />
        <Stat label="Our fee" value="€0.60/t" sub="per verified tonne, €0.40 above 5,000 t" />
      </div>

      <section className="card p-5">
        <h2 className="font-display text-lg font-bold">The trust rule</h2>
        <ol className="mt-3 grid gap-3 sm:grid-cols-4">
          {[
            ["Mill", "Records monthly fuel, gas, limestone and output, each with the source document. Every file is hashed."],
            ["Verifier", "Checks every number against its document. Can't approve while a document is missing."],
            ["Stripe meter", "Approval sends a tonnes_verified meter event. Rejection sends nothing."],
            ["Importer", "Prepays a €5,000 commitment by card. Verified tonnes draw down that credit on the invoice."],
          ].map(([h, p], i) => (
            <li key={h} className="flex flex-col gap-1 rounded-lg bg-chip p-3">
              <span className="font-mono text-xs text-muted">Step {i + 1}</span>
              <b className="font-display">{h}</b>
              <span className="text-sm text-ink-2">{p}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted">No sign-off, no charge, so the meter only counts data an accredited auditor has checked.</p>
      </section>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { href: "/mill", title: "Mill", who: "Kaveri Steel · Jamshedpur, India", what: "Enter a month, attach bills, submit shipments" },
          { href: "/verifier", title: "Verifier", who: "Accredited CBAM auditor", what: "Trace numbers to documents, approve or reject" },
          { href: "/importer", title: "Importer", who: "Rheinstahl Handel · Hamburg, Germany", what: "Pay commitment, see savings, invoice and report" },
        ].map((c) => (
          <Link key={c.href} href={c.href} className="card flex flex-col gap-1 p-4 hover:border-accent">
            <span className="font-display text-lg font-bold">{c.title} →</span>
            <span className="text-xs text-muted">{c.who}</span>
            <span className="text-sm text-ink-2">{c.what}</span>
          </Link>
        ))}
      </div>
      <p className="text-xs text-muted">
        Demo company names are fictional. Emission factors are IPCC 2006 defaults. Real CBAM steel monitoring uses a mass balance, so this is a simplification.
      </p>
    </div>
  );
}
