import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ConnectionError, finishSapSignIn, sapRedirectUri } from "@/lib/connectors/connection";

export const dynamic = "force-dynamic";

// "Sign in with SAP", step 2: SAP sends the mill back here after it approved (or refused) access.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const back = (ok: boolean, msg: string) =>
    NextResponse.redirect(`${process.env.APP_URL ?? new URL(req.url).origin}/mill?${new URLSearchParams({ sapSignIn: ok ? "ok" : "error", msg })}`);
  const mill = db().prepare("SELECT id FROM mills ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!mill) return back(false, "Run npm run setup first");
  if (q.get("error")) return back(false, q.get("error") === "access_denied" ? "SAP access was not approved." : `SAP sign-in failed: ${q.get("error")}`);
  const state = q.get("state") ?? "", code = q.get("code") ?? "";
  if (!state || !code) return back(false, "SAP did not return an approval code.");
  try {
    return back(true, await finishSapSignIn(mill.id, state, code, sapRedirectUri(req)));
  } catch (err) {
    if (err instanceof ConnectionError) return back(false, err.message);
    throw err;
  }
}
