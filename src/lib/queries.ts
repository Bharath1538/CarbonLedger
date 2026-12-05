import { db, getSetting } from "./db";
import { verifierMillIds, type User } from "./auth";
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

/** Everything one signed-in user may see, and nothing else:
 *  mill = its own mill; verifier = the mills assigned to it; importer = its own shipments; admin = all. */
export function getState(user: User) {
  const d = db();
  const all = <T>(sql: string, ...p: unknown[]) => d.prepare(sql).all(...p) as T[];
  const assigned = user.role === "verifier" ? verifierMillIds(user.id) : [];
  const inList = (ids: number[]) => (ids.length ? ids.join(",") : "-1"); // ids are integers from our own tables

  let shipmentRows: ShipmentRow[];
  if (user.role === "admin") shipmentRows = all("SELECT * FROM shipments ORDER BY code");
  else if (user.role === "mill") shipmentRows = all("SELECT * FROM shipments WHERE mill_id = ? ORDER BY code", user.mill_id);
  else if (user.role === "importer") shipmentRows = all("SELECT * FROM shipments WHERE importer_id = ? ORDER BY code", user.importer_id);
  else shipmentRows = all(`SELECT * FROM shipments WHERE mill_id IN (${inList(assigned)}) ORDER BY code`);

  const months: MonthRow[] = user.role === "admin" ? all("SELECT * FROM months ORDER BY month DESC")
    : user.role === "mill" ? all("SELECT * FROM months WHERE mill_id = ? ORDER BY month DESC", user.mill_id)
    : user.role === "verifier" ? all(`SELECT * FROM months WHERE mill_id IN (${inList(assigned)}) ORDER BY month DESC`)
    : all(`SELECT * FROM months WHERE id IN (${inList(shipmentRows.map((s) => s.month_id))}) ORDER BY month DESC`);
  const mills = new Map((all<{ id: number; name: string; country: string }>("SELECT id, name, country FROM mills")).map((m) => [m.id, m]));
  const importerNames = new Map((all<{ id: number; name: string }>("SELECT id, name FROM importers")).map((i) => [i.id, i.name]));

  const shipments = shipmentRows.map((s) => {
    const m = months.find((x) => x.id === s.month_id);
    const country = mills.get(s.mill_id)?.country ?? "IN"; // savings are measured against that mill's country default
    const see = s.see ?? 0;
    return {
      ...s,
      mill_name: mills.get(s.mill_id)?.name ?? "",
      importer_name: importerNames.get(s.importer_id) ?? "",
      month: m?.month ?? "",
      month_ready: Boolean(m?.ready),
      cost_default_eur: costPerTonneDefault(country, 2026) * s.tonnes,
      cost_actual_eur: s.status === "verified" ? costPerTonneActual(see, 2026) * s.tonnes : null,
      gross_saving_eur: s.status === "verified" ? grossSavingPerTonne(see, country, 2026) * s.tonnes : 0,
      platform_fee_eur: s.status === "verified" ? serviceFeeEur(s.tonnes) : 0,
      success_fee_eur: s.status === "verified" ? successFeeEur(Math.round(grossSavingPerTonne(see, country, 2026) * s.tonnes)) : 0,
    };
  }).map((s) => ({ ...s, service_fee_eur: s.platform_fee_eur + s.success_fee_eur }));
  const importer = user.role === "importer" ? d.prepare("SELECT * FROM importers WHERE id = ?").get(user.importer_id) as ImporterRow | undefined : undefined;
  const mill = user.role === "mill" ? d.prepare("SELECT * FROM mills WHERE id = ?").get(user.mill_id) as Record<string, unknown> | undefined : undefined;
  const country = String(mill?.country ?? (shipmentRows[0] ? mills.get(shipmentRows[0].mill_id)?.country : undefined) ?? "IN");
  const verifiedTonnes = shipments.filter((s) => s.status === "verified").reduce((n, s) => n + s.tonnes, 0);
  const savedEur = shipments.reduce((n, s) => n + Math.round(s.gross_saving_eur), 0);

  return {
    user: { name: user.name, email: user.email, role: user.role },
    ready: user.role === "mill" ? Boolean(mill) : user.role === "importer" ? Boolean(importer) : true,
    importer: importer ?? null,
    mill: mill ?? null,
    months: months.map((m) => ({ ...m, mill_name: mills.get(m.mill_id)?.name ?? "" })),
    shipments,
    // A mill picks which importer a shipment goes to.
    importers: user.role === "mill" ? all<{ id: number; name: string; city: string; country: string }>("SELECT id, name, city, country FROM importers ORDER BY name") : [],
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
    // Stripe webhooks and the activity log are CarbonLedger's own records.
    events: user.role === "admin" ? d.prepare("SELECT stripe_id, type, summary, received_at FROM webhook_events ORDER BY id DESC LIMIT 30").all() : [],
    appLog: user.role === "admin" ? d.prepare("SELECT at, actor, message FROM app_log ORDER BY id DESC LIMIT 40").all() : [],
  };
}

export type AppState = ReturnType<typeof getState>;
