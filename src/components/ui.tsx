export function StatusPill({ status }: { status: string }) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    verified: { bg: "var(--ok-bg)", fg: "var(--ok)", label: "Verified" },
    failed: { bg: "var(--bad-bg)", fg: "var(--bad)", label: "Rejected" },
    submitted: { bg: "var(--warn-bg)", fg: "var(--warn)", label: "Awaiting verifier" },
    draft: { bg: "var(--chip)", fg: "var(--muted)", label: "Draft" },
  };
  const s = map[status] ?? map.draft;
  return (
    <span className="inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-xs font-medium" style={{ background: s.bg, color: s.fg }}>
      {s.label}
    </span>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card flex min-w-0 flex-col gap-1 p-4">
      <span className="label">{label}</span>
      <span className="font-display text-2xl font-bold">{value}</span>
      {sub ? <span className="text-xs text-muted">{sub}</span> : null}
    </div>
  );
}

export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-2">
      <span className="label">{eyebrow}</span>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-balance">{title}</h1>
      {children ? <p className="max-w-[70ch] text-ink-2">{children}</p> : null}
    </div>
  );
}

export function SetupNeeded() {
  return (
    <div className="card p-5">
      <h2 className="font-display text-lg font-bold">Setup needed</h2>
      <p className="mt-1 text-ink-2">
        Put your sandbox key in <code className="font-mono text-sm">.env.local</code>, then run <code className="font-mono text-sm">npm run setup</code>.
      </p>
    </div>
  );
}

export const t = (n: number, d = 0) => n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
export const money = (n: number, d = 0) => "€" + t(n, d);
export const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
