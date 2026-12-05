import { millOf, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { ConnectionError, finishSapSignIn, sapRedirectUri } from "@/lib/connectors/connection";

export const dynamic = "force-dynamic";

// "Sign in with SAP", step 2: SAP sends the mill back here after it approved (or refused) access.
export async function GET(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const q = new URL(req.url).searchParams;
  const back = (ok: boolean, msg: string) =>
    NextResponse.redirect(`${process.env.APP_URL ?? new URL(req.url).origin}/mill?${new URLSearchParams({ sapSignIn: ok ? "ok" : "error", msg })}`);
  const mill = millOf(user);
  if (!mill) return back(false, "No mill on this account");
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
