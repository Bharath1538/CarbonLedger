"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHead } from "@/components/ui";
import { postJson } from "@/components/useAppState";

interface Data {
  mills: { id: number; name: string; country: string }[];
  verifiers: { id: number; name: string; email: string; millIds: number[] }[];
}

export default function TeamPage() {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => fetch("/api/admin/verifiers", { cache: "no-store" }).then((r) => r.json()).then(setData), []);
  useEffect(() => { load(); }, [load]);

  async function toggle(verifierId: number, millId: number, assigned: boolean) {
    setMsg(null);
    try { await postJson("/api/admin/verifiers", { verifierId, millId, assigned }); await load(); }
    catch (err) { setMsg((err as Error).message); }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHead eyebrow="CarbonLedger" title="Verifier assignments">
        A verifier sees only the shipments and month data of the mills ticked here. New verifiers start with none.
      </PageHead>
      {msg ? <p role="alert" className="text-sm text-bad">{msg}</p> : null}
      <section className="card overflow-x-auto p-0">
        <table className="table w-full text-sm">
          <thead><tr><th className="px-4 py-2 text-left">Verifier</th>{data?.mills.map((m) => <th key={m.id} className="px-4 py-2 text-left">{m.name} <span className="font-normal text-muted">({m.country})</span></th>)}</tr></thead>
          <tbody>
            {data?.verifiers.length ? data.verifiers.map((v) => (
              <tr key={v.id} className="border-t border-line">
                <td className="px-4 py-2"><b>{v.name}</b><div className="text-xs text-muted">{v.email}</div></td>
                {data.mills.map((m) => (
                  <td key={m.id} className="px-4 py-2">
                    <input type="checkbox" aria-label={`${m.name} reviewed by ${v.name}`} checked={v.millIds.includes(m.id)} onChange={(e) => toggle(v.id, m.id, e.target.checked)} />
                  </td>
                ))}
              </tr>
            )) : <tr><td className="px-4 py-3 text-muted" colSpan={99}>{data ? "No verifier accounts yet." : "Loading…"}</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
