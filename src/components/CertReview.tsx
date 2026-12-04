"use client";

import { useEffect, useMemo } from "react";
import type { CertRow } from "@/lib/datapack/pdfcert";
import { MATERIALS } from "@/lib/datapack/materials";

const TEXT_FIELDS: { key: keyof CertRow; label: string; width: string }[] = [
  { key: "Cert_No", label: "Certificate no.", width: "w-32" },
  { key: "Lot", label: "Lot (* = monthly)", width: "w-44" },
  { key: "Sample_Date", label: "Sample date", width: "w-28" },
  { key: "Carbon", label: "Carbon", width: "w-20" },
  { key: "Lab", label: "Lab", width: "w-44" },
];

/** Values read automatically from lab-certificate PDFs. The mill checks each one against its PDF before import. */
export default function CertReview({ rows, pdfs, onChange }: { rows: CertRow[]; pdfs: File[]; onChange: (rows: CertRow[]) => void }) {
  const urls = useMemo(() => Object.fromEntries(pdfs.map((f) => [f.name, URL.createObjectURL(f)])), [pdfs]);
  useEffect(() => () => Object.values(urls).forEach(URL.revokeObjectURL), [urls]);
  const set = (i: number, key: keyof CertRow, value: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  const input = "rounded-lg border border-line bg-surface px-2 py-1";

  return (
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-sm text-ink-2">
        These values were read from the PDFs automatically (Groq). Open each PDF and check every value before importing:
        the verifier will see that the mill confirmed them.
      </p>
      {rows.map((r, i) => (
        <fieldset key={i} className="rounded-lg border border-line p-3 text-sm">
          <legend className="px-1 font-bold">
            Certificate {i + 1} ·{" "}
            <a className="text-accent underline-offset-2 hover:underline" href={urls[r.Source_PDF]} target="_blank" rel="noopener">{r.Source_PDF}</a>
          </legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">Material</span>
              <select className={input} value={r.Material_Code}
                onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, Material_Code: e.target.value, Basis: e.target.value === "NATGAS" ? "kgC_per_Nm3" : "pct" } : x)))}>
                <option value="">Pick a material…</option>
                {MATERIALS.filter((m) => m.role !== "no-carbon").map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
              </select>
            </label>
            {TEXT_FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1">
                <span className="text-xs text-muted">{f.label}{f.key === "Carbon" ? (r.Basis === "pct" ? " (%)" : " (kg C/Nm³)") : ""}</span>
                <input className={`${input} ${f.width}`} value={r[f.key]} onChange={(e) => set(i, f.key, e.target.value)} />
              </label>
            ))}
          </div>
          {r.Extraction_Note ? <p className="mt-2 rounded bg-warn-bg px-2 py-1 text-warn">{r.Extraction_Note}</p> : null}
        </fieldset>
      ))}
    </div>
  );
}
