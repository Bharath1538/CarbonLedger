"use client";

import Link from "next/link";
import { useAppState } from "@/components/useAppState";
import { PageHead, Stat, SetupNeeded, money, t } from "@/components/ui";

export default function Overview() {
  const { state } = useAppState();
  if (state && !state.ready) return <SetupNeeded />;
  const r = state?.rule;
  const nov = state?.months.find((m) => m.month === "2026-11");

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="EU CBAM · definitive period since 1 Jan 2026" title="Verified carbon data for imported steel, billed per tonne">
        When a non-EU steel mill can&apos;t prove its real emissions, its EU buyer pays CBAM on the EU&apos;s default value plus a mark-up.
        CarbonLedger turns the mill&apos;s bills and meter readings into verifier-ready data. The importer pays us only for tonnes an accredited verifier has signed off.
      </PageHead>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={`EU default, ${r?.country ?? "…"} CN 7208`} value={r ? `${t(r.defaultValue, 2)} t` : "…"} sub={r ? `${t(r.default_with_markup_2026, 2)} t with 2026 mark-up (+10%)` : ""} />
        <Stat label="CBAM cost on defaults" value={r ? `${money(r.cost_per_tonne_default_2026)}/t` : "…"} sub="2026, after free-allocation deduction" />
        <Stat label="This mill, mass balance" value={nov?.see != null ? `${t(nov.see, 2)} t` : "…"} sub="CO₂e per tonne, Nov 2026, direct only" />
        <Stat label="Our fee" value="€0.60/t" sub="per verified tonne, €0.40 above 5,000 t" />
      </div>

      <section className="card p-5">
        <h2 className="font-display text-lg font-semibold">The trust rule</h2>
        <ol className="mt-3 grid gap-3 sm:grid-cols-4">
          {[
            ["Mill", "Uploads the month-end exports it already has: ERP receipts, stock survey, lab certificates, gas meter, production. We flag data gaps and build the carbon mass balance."],
            ["Verifier", "Traces each number to the uploaded rows and reviews the mill's gap-filling decisions. Can't approve while an issue is open."],
            ["Stripe meter", "Approval sends a tonnes_verified meter event. Rejection sends nothing."],
            ["Importer", "Prepays a €5,000 commitment by card. Verified tonnes draw down that credit on the invoice."],
          ].map(([h, p], i) => (
            <li key={h} className="flex min-w-0 flex-col gap-1 rounded-lg bg-chip p-3">
              <span className="text-xs font-semibold text-accent">Step {i + 1}</span>
              <b className="font-display">{h}</b>
              <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">{p}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted">No sign-off, no charge, so the meter only counts data an accredited auditor has checked.</p>
      </section>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { href: "/mill", title: "Mill", who: `Kaveri Steel · ${r?.country ?? "…"}`, what: "Upload month-end exports, fix data gaps, submit shipments" },
          { href: "/verifier", title: "Verifier", who: "Accredited CBAM auditor", what: "Trace numbers to documents, approve or reject" },
          { href: "/importer", title: "Importer", who: "Rheinstahl Handel · Hamburg, Germany", what: "Pay commitment, see savings, invoice and report" },
        ].map((c) => (
          <Link key={c.href} href={c.href} className="card flex flex-col gap-1 p-4 hover:border-accent">
            <span className="font-display text-lg font-semibold">{c.title} →</span>
            <span className="text-xs text-muted">{c.who}</span>
            <span className="text-sm text-ink-2">{c.what}</span>
          </Link>
        ))}
      </div>
      <p className="text-xs text-muted">
        Demo company names and all plant data are fictional (synthetic exports in sample-data/). The mass balance is at installation level; per-process attribution and waste-gas rules are not modelled.
      </p>
    </div>
  );
}
