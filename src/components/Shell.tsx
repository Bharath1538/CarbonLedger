"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import EventsPanel from "./EventsPanel";

const NAV = [
  { href: "/", label: "Overview", who: "" },
  { href: "/mill", label: "Mill", who: "Kaveri Steel · India" },
  { href: "/verifier", label: "Verifier", who: "Accredited auditor" },
  { href: "/importer", label: "Importer", who: "Rheinstahl Handel · Germany" },
  { href: "/provider", label: "CarbonLedger", who: "Our view: have we been paid?" },
];

export default function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="font-display text-lg font-extrabold tracking-tight">
            CarbonLedger
          </Link>
          <span className="hidden text-xs text-muted sm:inline">CBAM data, billed per verified tonne · Stripe sandbox</span>
          <nav className="ml-auto flex flex-wrap gap-1" aria-label="Role">
            {NAV.map((n) => {
              const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`rounded-lg px-3 py-1.5 text-sm ${active ? "bg-ink text-bg" : "text-ink-2 hover:bg-chip"}`}
                  title={n.who}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1280px] gap-5 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <main className="min-w-0">{children}</main>
        <EventsPanel />
      </div>
    </div>
  );
}
