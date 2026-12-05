import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ConnectionError, SapSignIn, sapRedirectUri, startSapSignIn } from "@/lib/connectors/connection";

// "Sign in with SAP", step 1: returns SAP's login and approval page to send the mill to.
export async function POST(req: Request) {
  const mill = db().prepare("SELECT id FROM mills ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!mill) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  const parsed = SapSignIn.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  try {
    return NextResponse.json({ redirect: startSapSignIn(mill.id, parsed.data, sapRedirectUri(req)) });
  } catch (err) {
    if (err instanceof ConnectionError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
}
