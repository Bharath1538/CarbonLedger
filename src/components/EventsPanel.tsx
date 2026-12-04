"use client";

import { useAppState } from "./useAppState";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Right-hand panel: Stripe webhooks as they arrive + what each role did. Judges watch this. */
export default function EventsPanel() {
  const { state, error } = useAppState(1500);
  const events = (state?.events ?? []) as { stripe_id: string; type: string; summary: string | null; received_at: string }[];
  const log = (state?.appLog ?? []) as { at: string; actor: string; message: string }[];
  return (
    <aside id="stripe-events" className="flex min-w-0 scroll-mt-24 flex-col gap-4 xl:sticky xl:top-[92px] xl:self-start">
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Stripe webhooks</h2>
          <span className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <span className="relative inline-flex h-2 w-2">
              {!error ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: "var(--ok)" }} /> : null}
              <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: error ? "var(--bad)" : "var(--ok)" }} />
            </span>
            {error ? "Offline" : "Listening"}
          </span>
        </div>
        {events.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted">
            No events yet. Start the app with <code className="font-mono text-xs">npm run demo</code> (app + Stripe listener together), then pay the commitment.
          </p>
        ) : (
          <ul className="max-h-[360px] divide-y divide-line overflow-y-auto">
            {events.map((e) => (
              <li key={e.stripe_id} className="px-4 py-2.5 hover:bg-chip">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span title="Signature checked; our endpoint answered 200" className="badge shrink-0 px-1.5" style={{ background: "var(--ok-bg)", color: "var(--ok)" }}>200</span>
                    <span className="truncate font-mono text-xs font-medium text-ink">{e.type}</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-muted">{time(e.received_at)}</span>
                </div>
                {e.summary ? <p className="mt-1 text-xs text-ink-2">{e.summary}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Activity</h2>
        </div>
        {log.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted">Nothing yet.</p>
        ) : (
          <ul className="flex max-h-[320px] flex-col gap-2.5 overflow-y-auto overflow-x-hidden px-4 py-3 text-xs">
            {log.map((l, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="w-14 shrink-0 font-mono text-muted">{time(l.at)}</span>
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                  <b className="font-semibold capitalize text-ink">{l.actor}</b> <span className="text-ink-2">{l.message}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
