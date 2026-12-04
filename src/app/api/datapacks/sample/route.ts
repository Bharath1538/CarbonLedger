import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import fs from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { importPack } from "@/lib/datapack/store";
import { PackError } from "@/lib/datapack/parse";

// Demo fallback: import the committed sample pack (sample-data/2026-12) without picking files.
export async function POST(req: Request) {
  const limited = rateLimit(req, "uploads");
  if (limited) return limited;
  const mill = db().prepare("SELECT id FROM mills ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!mill) return NextResponse.json({ error: "Run npm run setup first" }, { status: 400 });
  const dir = path.join(process.cwd(), "sample-data", "2026-12");
  if (!fs.existsSync(dir)) return NextResponse.json({ error: "Run npm run sample-data first" }, { status: 400 });
  try {
    const incoming = fs.readdirSync(dir).filter((f) => f.endsWith(".csv"))
      .map((f) => ({ filename: f, content: fs.readFileSync(path.join(dir, f)) }));
    const { month, result } = importPack(mill.id, incoming);
    return NextResponse.json({ ok: true, month, openIssues: result.openBlocking });
  } catch (err) {
    if (err instanceof PackError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
