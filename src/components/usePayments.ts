"use client";

import { useCallback, useEffect, useState } from "react";

export interface PaymentsData {
  error?: string;
  payments: {
    id: string; created: number; description: string | null; amount: number; currency: string; status: string; paid: boolean;
    card: string | null; receipt_url: string | null; fee: number | null; net: number | null; settlement_currency: string | null; available_on: number | null;
  }[];
  invoices: {
    id: string; number: string | null; status: string | null; subtotal: number; credits: number; amount_due: number; amount_paid: number;
    paid_at: number | null; hosted_invoice_url: string | null; invoice_pdf: string | null;
  }[];
  provider: {
    cash_collected: number; usage_billed: number; credit_remaining: number;
    balance_available: { amount: number; currency: string }[]; balance_pending: { amount: number; currency: string }[];
  };
  streams: { commitment: number; platform_fee: number; success_fee: number; onboarding: number; onboarding_count: number };
}

/** Loads payments/invoices from Stripe; reloads whenever `trigger` changes (e.g. a new webhook). */
export function usePayments(trigger: unknown) {
  const [data, setData] = useState<PaymentsData | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/payments", { cache: "no-store" });
    setData(await res.json());
  }, []);
  useEffect(() => { load(); }, [load, trigger]);
  return { data, reload: load };
}

export const cur = (cents: number, currency = "eur") =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: 2 }).format(cents / 100);

export const day = (unix: number | null) =>
  unix ? new Date(unix * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "–";
