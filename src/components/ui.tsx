type Tone = "ok" | "warn" | "bad" | "neutral";

const TONES: Record<Tone, { bg: string; fg: string }> = {
  ok: { bg: "var(--ok-bg)", fg: "var(--ok)" },
  warn: { bg: "var(--warn-bg)", fg: "var(--warn)" },
  bad: { bg: "var(--bad-bg)", fg: "var(--bad)" },
  neutral: { bg: "var(--chip)", fg: "var(--ink-2)" },
};

/** Small status badge; "ok" gets a tick like a settled payment. */
export function Badge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const c = TONES[tone];
  return (
    <span className="badge" style={{ background: c.bg, color: c.fg }}>
      {children}
      {tone === "ok" ? (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m2.5 6.2 2.3 2.3 4.7-5" />
        </svg>
      ) : null}
    </span>
  );
}

export function StatusPill({ status }: { status: string }) {
  const map: Record<string, { tone: Tone; label: string }> = {
    verified: { tone: "ok", label: "Verified" },
    failed: { tone: "bad", label: "Rejected" },
    submitted: { tone: "warn", label: "Awaiting verifier" },
    draft: { tone: "neutral", label: "Draft" },
  };
  const s = map[status] ?? map.draft;
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card flex min-w-0 flex-col gap-1 p-4">
      <span className="text-sm font-medium text-ink-2">{label}</span>
      <span className="text-[22px] leading-tight font-semibold tracking-tight num">{value}</span>
      {sub ? <span className="text-xs text-muted">{sub}</span> : null}
    </div>
  );
}

export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-1 flex flex-col gap-1.5 border-b border-line pb-5">
      <span className="text-sm font-medium text-accent">{eyebrow}</span>
      <h1 className="text-[28px] leading-tight font-bold tracking-tight text-balance">{title}</h1>
      {children ? <p className="mt-1 max-w-[72ch] text-ink-2">{children}</p> : null}
    </div>
  );
}

export function SetupNeeded() {
  return (
    <div className="card p-5">
      <h2 className="text-base font-semibold">Setup needed</h2>
      <p className="mt-1 text-ink-2">
        Put your sandbox key in <code className="font-mono text-sm">.env.local</code>, then run <code className="font-mono text-sm">npm run setup</code>.
      </p>
    </div>
  );
}

export const t = (n: number, d = 0) => n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
export const money = (n: number, d = 0) => "€" + t(n, d);
export const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
