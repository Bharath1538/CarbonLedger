import { db, missingEvidence, EVIDENCE_LABELS, type EvidenceKind } from "./db";
import {
  RULE_7208_INDIA, CERT_PRICE_EUR, defaultWithMarkup, costPerTonneDefault, costPerTonneActual,
  grossSavingPerTonne, serviceFeeEur, directEmissions,
} from "./cbam";

export interface ActivityRow {
  id: number; mill_id: number; month: string; coking_coal: number; natural_gas: number;
  limestone: number; production_t: number; created_at: string;
}
export interface EvidenceRow { id: number; activity_id: number; kind: EvidenceKind; filename: string; sha256: string; uploaded_at: string }
export interface ShipmentRow {
  id: number; code: string; mill_id: number; importer_id: number; activity_id: number; cn_code: string;
  tonnes: number; status: "draft" | "submitted" | "verified" | "failed"; see: number | null;
  verifier_note: string | null; meter_event_identifier: string | null; decided_at: string | null;
}
export interface ImporterRow {
  id: number; name: string; city: string; country: string; stripe_customer_id: string; subscription_id: string;
  commitment_paid: number; credit_grant_id: string | null; report_unlocked: number;
}

export function getState() {
  const d = db();
  const importer = d.prepare("SELECT * FROM importers ORDER BY id LIMIT 1").get() as ImporterRow | undefined;
  const mill = d.prepare("SELECT * FROM mills ORDER BY id LIMIT 1").get() as Record<string, unknown> | undefined;
  const activity = (d.prepare("SELECT * FROM activity ORDER BY month DESC").all() as ActivityRow[]).map((a) => {
    const evidence = d.prepare("SELECT id, activity_id, kind, filename, sha256, uploaded_at FROM evidence WHERE activity_id = ? ORDER BY id").all(a.id) as EvidenceRow[];
    const emissions = directEmissions(a);
    return {
      ...a,
      emissions_t: emissions,
      see: a.production_t ? emissions / a.production_t : 0,
      evidence: evidence.map((e) => ({ ...e, label: EVIDENCE_LABELS[e.kind] ?? e.kind })),
      missing: missingEvidence(a.id).map((k) => ({ kind: k, label: EVIDENCE_LABELS[k] })),
    };
  });
  const shipments = (d.prepare("SELECT * FROM shipments ORDER BY code").all() as ShipmentRow[]).map((s) => {
    const see = s.see ?? 0;
    return {
      ...s,
      month: activity.find((a) => a.id === s.activity_id)?.month ?? "",
      cost_default_eur: costPerTonneDefault(2026) * s.tonnes,
      cost_actual_eur: s.status === "verified" ? costPerTonneActual(see, 2026) * s.tonnes : null,
      gross_saving_eur: s.status === "verified" ? grossSavingPerTonne(see, 2026) * s.tonnes : 0,
      service_fee_eur: s.status === "verified" ? serviceFeeEur(s.tonnes) : 0,
    };
  });
  const verifiedTonnes = shipments.filter((s) => s.status === "verified").reduce((n, s) => n + s.tonnes, 0);
  const events = d.prepare("SELECT stripe_id, type, summary, received_at FROM webhook_events ORDER BY id DESC LIMIT 30").all();
  const appLog = d.prepare("SELECT at, actor, message FROM app_log ORDER BY id DESC LIMIT 30").all();

  return {
    ready: Boolean(importer),
    importer: importer ?? null,
    mill: mill ?? null,
    activity,
    shipments,
    totals: {
      verified_tonnes: verifiedTonnes,
      service_fee_eur: serviceFeeEur(verifiedTonnes),
      gross_saving_eur: shipments.reduce((n, s) => n + s.gross_saving_eur, 0),
    },
    rule: {
      ...RULE_7208_INDIA,
      default_with_markup_2026: defaultWithMarkup(2026),
      cost_per_tonne_default_2026: costPerTonneDefault(2026),
      cert_price: CERT_PRICE_EUR,
    },
    events,
    appLog,
  };
}

export type AppState = ReturnType<typeof getState>;
