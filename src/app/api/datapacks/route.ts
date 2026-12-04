import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { db } from "@/lib/db";
import { importPack } from "@/lib/datapack/store";
import { PackError } from "@/lib/datapack/parse";

// Mill uploads its month-end exports (5 CSV files) as one data pack.
export async function POST(req: Request) {
  const limited = rateLimit(req, "uploads");
  if (limited) return limited;
  const mill = db().prepare("SELECT id FROM mills ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!mill) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return NextResponse.json({ error: "Choose the 5 CSV exports for one month" }, { status: 400 });
  if (files.some((f) => f.size > 5_000_000)) return NextResponse.json({ error: "Each file must be under 5 MB" }, { status: 400 });
  try {
    const incoming = await Promise.all(files.map(async (f) => ({ filename: f.name, content: Buffer.from(await f.arrayBuffer()) })));
    const { month, result } = importPack(mill.id, incoming);
    return NextResponse.json({ ok: true, month, openIssues: result.openBlocking });
  } catch (err) {
    if (err instanceof PackError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
