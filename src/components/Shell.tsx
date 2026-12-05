"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import EventsPanel from "./EventsPanel";
import ThemeToggle from "./ThemeToggle";

type IconName = "home" | "factory" | "shield" | "building" | "wallet" | "users";
export interface ShellUser { name: string; email: string; role: "mill" | "verifier" | "importer" | "admin"; org: string | null }

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <path d="M3 7.5 8 3l5 4.5V13a.5.5 0 0 1-.5.5h-3v-4h-3v4h-3A.5.5 0 0 1 3 13V7.5Z" />,
    factory: <path d="M2 13.5V6l3.5 2.5V6L9 8.5V3h3.5l1 10.5H2Zm3-2h1m2 0h1m2 0h1" />,
    shield: <path d="M8 2 3 4v3.6c0 3 2.1 5.4 5 6.4 2.9-1 5-3.4 5-6.4V4L8 2Zm-2.2 6.2L7.4 9.8l3-3.1" />,
    building: <path d="M3 13.5V3.5h6v10M9 6.5h4v7M2 13.5h12M5 5.5h2M5 8h2M5 10.5h2M11 9h0M11 11h0" />,
    wallet: <path d="M2.5 4.5h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-8a1.5 1.5 0 0 1 1.5-1.5h8.5M11 9.25h.5" />,
    users: <path d="M6 7.5a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5ZM1.75 13.5c.4-2.3 2.1-3.75 4.25-3.75s3.85 1.45 4.25 3.75M10.5 3.2a2.25 2.25 0 0 1 0 4.1M12 9.9c1.2.5 2 1.7 2.25 3.6" />,
  };
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

type NavItem = { section?: string; href: string; label: string; icon: IconName };
// Each role sees only its own pages (the pages and the API check the role again on the server).
const NAV: Record<ShellUser["role"], NavItem[]> = {
  mill: [{ section: "Your mill", href: "/mill", label: "Data & shipments", icon: "factory" }],
  verifier: [{ section: "Verification", href: "/verifier", label: "Reviews", icon: "shield" }],
  importer: [{ section: "Your company", href: "/importer", label: "Imports & billing", icon: "building" }],
  admin: [{ section: "CarbonLedger", href: "/provider", label: "Revenue", icon: "wallet" }, { href: "/team", label: "Team", icon: "users" }],
};
const ROLE_LABEL: Record<ShellUser["role"], string> = { mill: "Mill", verifier: "Verifier", importer: "Importer", admin: "CarbonLedger admin" };

async function logOut() {
  await fetch("/api/auth/logout", { method: "POST" });
  window.location.href = "/";
}

const isActive = (href: string, path: string) => (href === "/" ? path === "/" : path.startsWith(href));

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-chip">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent text-accent-ink" aria-hidden>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M3 4.5h10M3 8h10M3 11.5h6" />
        </svg>
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-semibold text-ink">CarbonLedger</span>
        <span className="truncate text-xs text-muted">CBAM data · per tonne</span>
      </span>
    </Link>
  );
}

export default function Shell({ children, user }: { children: React.ReactNode; user: ShellUser | null }) {
  const path = usePathname();
  const items: NavItem[] = user ? [{ href: "/", label: "Home", icon: "home" }, ...NAV[user.role]] : [];
  const sandbox = (
    <div className="sticky top-0 z-30 flex h-7 items-center justify-center gap-2 border-b text-xs font-semibold" style={{ background: "var(--sandbox-bg)", color: "var(--sandbox)", borderColor: "color-mix(in srgb, var(--sandbox) 25%, transparent)" }}>
      <span className="badge" style={{ background: "var(--sandbox)", color: "var(--sandbox-bg)" }}>Sandbox</span>
      <span className="truncate">Stripe test mode · test cards only, no real money moves</span>
    </div>
  );

  // Signed out: Home only, no sidebar.
  if (!user) {
    return (
      <div className="min-h-screen">
        {sandbox}
        <header className="sticky top-7 z-20 border-b border-line bg-surface/90 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-[1180px] items-center gap-3 px-4 lg:px-8">
            <Brand />
            <div className="ml-auto"><ThemeToggle /></div>
          </div>
        </header>
        <main className="mx-auto max-w-[1180px] px-4 py-8 lg:px-8">{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      {sandbox}

      <div className="lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
        {/* Sidebar (desktop) */}
        <aside className="hidden border-r border-line bg-sidebar lg:sticky lg:top-7 lg:flex lg:h-[calc(100vh-28px)] lg:flex-col lg:gap-4 lg:p-3">
          <Brand />
          <nav className="flex flex-col gap-0.5" aria-label="Main">
            {items.map((n) => {
              const active = isActive(n.href, path);
              return (
                <div key={n.href}>
                  {n.section ? <div className="mt-4 mb-1 px-2 text-xs font-semibold text-muted">{n.section}</div> : null}
                  <Link
                    href={n.href}

                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm font-medium ${active ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-chip hover:text-ink"}`}
                  >
                    <Icon name={n.icon} />
                    {n.label}
                  </Link>
                </div>
              );
            })}
          </nav>
          <div className="mt-auto flex flex-col gap-2 rounded-md border border-line bg-surface p-3 text-xs">
            <span className="truncate font-semibold text-ink">{user.name}</span>
            <span className="truncate text-muted">{user.email}</span>
            <button type="button" className="btn btn-ghost !min-h-[28px] text-xs" onClick={logOut}>Log out</button>
          </div>
        </aside>

        <div className="min-w-0">
          {/* Top bar: who you are looking as + webhook status. Holds the nav on small screens. */}
          <header className="sticky top-7 z-20 border-b border-line bg-surface/90 backdrop-blur">
            <div className="flex h-12 items-center gap-3 px-4 lg:px-8">
              <div className="lg:hidden"><Brand /></div>
              <div className="hidden min-w-0 items-center gap-2 text-sm lg:flex">
                <span className="badge">{ROLE_LABEL[user.role]}</span>
                <span className="truncate font-semibold text-ink">{user.org ?? user.name}</span>
              </div>
              <div className="ml-auto flex items-center gap-2">
                {user.role === "admin" ? <a href="#stripe-events" className="btn btn-ghost !min-h-[28px] !px-2.5 text-xs">Stripe events</a> : null}
                <ThemeToggle />
                <span className="lg:hidden"><button type="button" className="btn btn-ghost !min-h-[28px] !px-2.5 text-xs" onClick={logOut}>Log out</button></span>
              </div>
            </div>
            <nav className="flex gap-1 overflow-x-auto px-4 pb-2 lg:hidden" aria-label="Main">
              {items.map((n) => {
                const active = isActive(n.href, path);
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium ${active ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-chip"}`}
                  >
                    <Icon name={n.icon} />
                    {n.label}
                  </Link>
                );
              })}
            </nav>
          </header>

          {user.role === "admin" ? (
            <div className="mx-auto grid max-w-[1320px] gap-6 px-4 py-6 lg:px-8 xl:grid-cols-[minmax(0,1fr)_340px]">
              <main className="min-w-0">{children}</main>
              <EventsPanel />
            </div>
          ) : (
            <main className="mx-auto min-w-0 max-w-[1180px] px-4 py-6 lg:px-8">{children}</main>
          )}
        </div>
      </div>
    </div>
  );
}
