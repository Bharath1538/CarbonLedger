import { db, getSetting } from "./db";
import {
  ruleFor, DEFAULTS_7208, CERT_PRICE_EUR, defaultWithMarkup, costPerTonneDefault, costPerTonneActual,
  grossSavingPerTonne, serviceFeeEur, successFeeEur,
} from "./cbam";

export interface MonthRow {
  id: number; mill_id: number; month: string; pack_id: number; hrc_t: number | null; co2_t: number | null;
  see: number | null; ready: number; open_issues: number; updated_at: string;
}
export interface ShipmentRow {
  id: number; code: string; mill_id: number; importer_id: number; month_id: number; cn_code: string;
  tonnes: number; status: "submitted" | "verified" | "failed"; see: number | null;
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
  const country = String(mill?.country ?? "IN");
  const months = d.prepare("SELECT * FROM months ORDER BY month DESC").all() as MonthRow[];
  const shipments = (d.prepare("SELECT * FROM shipments ORDER BY code").all() as ShipmentRow[]).map((s) => {
    const m = months.find((x) => x.id === s.month_id);
    const see = s.see ?? 0;
    return {
      ...s,
      month: m?.month ?? "",
      month_ready: Boolean(m?.ready),
      cost_default_eur: costPerTonneDefault(country, 2026) * s.tonnes,
      cost_actual_eur: s.status === "verified" ? costPerTonneActual(see, 2026) * s.tonnes : null,
      gross_saving_eur: s.status === "verified" ? grossSavingPerTonne(see, country, 2026) * s.tonnes : 0,
      platform_fee_eur: s.status === "verified" ? serviceFeeEur(s.tonnes) : 0,
      success_fee_eur: s.status === "verified" ? successFeeEur(Math.round(grossSavingPerTonne(see, country, 2026) * s.tonnes)) : 0,
    };
  }).map((s) => ({ ...s, service_fee_eur: s.platform_fee_eur + s.success_fee_eur }));
  const verifiedTonnes = shipments.filter((s) => s.status === "verified").reduce((n, s) => n + s.tonnes, 0);
  const savedEur = shipments.reduce((n, s) => n + Math.round(s.gross_saving_eur), 0);
  const events = d.prepare("SELECT stripe_id, type, summary, received_at FROM webhook_events ORDER BY id DESC LIMIT 30").all();
  const appLog = d.prepare("SELECT at, actor, message FROM app_log ORDER BY id DESC LIMIT 40").all();

  return {
    ready: Boolean(importer),
    importer: importer ?? null,
    mill: mill ?? null,
    months,
    shipments,
    totals: {
      verified_tonnes: verifiedTonnes,
      platform_fee_eur: serviceFeeEur(verifiedTonnes),
      success_fee_eur: successFeeEur(savedEur),
      service_fee_eur: serviceFeeEur(verifiedTonnes) + successFeeEur(savedEur),
      gross_saving_eur: shipments.reduce((n, s) => n + s.gross_saving_eur, 0),
    },
    onboardingLinkUrl: getSetting("onboarding_link_url") ?? null,
    rule: {
      ...ruleFor(country),
      default_with_markup_2026: defaultWithMarkup(country, 2026),
      cost_per_tonne_default_2026: costPerTonneDefault(country, 2026),
      cert_price: CERT_PRICE_EUR,
    },
    countries: Object.entries(DEFAULTS_7208).map(([code, c]) => ({ code, ...c })),
    events,
    appLog,
  };
}

export type AppState = ReturnType<typeof getState>;
