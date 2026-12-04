"use client";

import { useAppState } from "./useAppState";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Right-hand panel: Stripe webhooks as they arrive + what each role did. Judges watch this. */
export default function EventsPanel() {
  const { state, error } = useAppState(1500);
  const events = (state?.events ?? []) as { stripe_id: string; type: string; summary: string | null; received_at: string }[];
  const log = (state?.appLog ?? []) as { at: string; actor: string; message: string }[];
  return (
    <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
      <section className="card p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-display text-base font-bold">Stripe webhooks</h2>
          <span className="flex items-center gap-1.5 text-xs text-muted">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: error ? "var(--bad)" : "var(--ok)" }} />
            {error ? "offline" : "live"}
          </span>
        </div>
        {events.length === 0 ? (
          <p className="text-sm text-muted">
            No events yet. Start the app with <code className="font-mono text-xs">npm run demo</code> (app + Stripe listener together), then pay the commitment.
          </p>
        ) : (
          <ul className="flex max-h-[340px] flex-col gap-2 overflow-y-auto">
            {events.map((e) => (
              <li key={e.stripe_id} className="rounded-lg bg-chip px-3 py-2">
                <div className="flex justify-between gap-2 font-mono text-xs">
                  <span className="truncate font-medium">{e.type}</span>
                  <span className="shrink-0 text-muted">{time(e.received_at)}</span>
                </div>
                {e.summary ? <p className="mt-1 text-xs text-ink-2">{e.summary}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card p-4">
        <h2 className="mb-2 font-display text-base font-bold">Activity</h2>
        {log.length === 0 ? (
          <p className="text-sm text-muted">Nothing yet.</p>
        ) : (
          <ul className="flex max-h-[300px] flex-col gap-2 overflow-y-auto overflow-x-hidden text-xs">
            {log.map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className="w-16 shrink-0 font-mono text-muted">{time(l.at)}</span>
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                  <b className="font-mono uppercase text-muted">{l.actor}</b> <span className="text-ink-2">{l.message}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
