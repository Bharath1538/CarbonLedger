import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ConnectionError, syncMonth } from "@/lib/connectors/connection";

// Monthly sync: pull the month from the connected ERP, add the lab + gas-meter files, import.
export async function POST(req: Request) {
  const mill = db().prepare("SELECT id FROM mills ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!mill) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  const form = await req.formData();
  const month = String(form.get("month") ?? "");
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length !== 2) return NextResponse.json({ error: "Add the two plant exports: lab certificates and gas-meter daily totals" }, { status: 400 });
  if (files.some((f) => f.size > 5_000_000)) return NextResponse.json({ error: "Each file must be under 5 MB" }, { status: 400 });
  try {
    const plant = await Promise.all(files.map(async (f) => ({ filename: f.name, content: Buffer.from(await f.arrayBuffer()) })));
    const out = await syncMonth(mill.id, month, plant);
    return NextResponse.json({ ok: true, month: out.month, openIssues: out.result.openBlocking, pulled: out.pulled });
  } catch (err) {
    if (err instanceof ConnectionError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
}
