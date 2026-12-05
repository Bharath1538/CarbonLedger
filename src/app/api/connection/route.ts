import { millOf, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { ConnectionError, ConnectionInput, connectionView, saveConnection } from "@/lib/connectors/connection";

export const dynamic = "force-dynamic";


// The mill's data source, without the API key.
export async function GET() {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const id = millOf(user)?.id;
  if (!id) return NextResponse.json({ error: "No mill on this account" }, { status: 400 });
  return NextResponse.json(connectionView(id));
}

// Choose the data source. ERP connections are tested before they are saved.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const id = millOf(user)?.id;
  if (!id) return NextResponse.json({ error: "No mill on this account" }, { status: 400 });
  const parsed = ConnectionInput.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  try {
    const message = await saveConnection(id, parsed.data);
    return NextResponse.json({ ok: true, message, connection: connectionView(id) });
  } catch (err) {
    if (err instanceof ConnectionError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
}
