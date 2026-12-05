import { millOf, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { importPack } from "@/lib/datapack/store";
import { PackError } from "@/lib/datapack/parse";
import { ConfirmedCerts, isPdf, type CertRow } from "@/lib/datapack/pdfcert";

// Mill uploads its month-end exports (CSV/Excel, plus optional lab-certificate PDFs) as one data pack.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "uploads");
  if (limited) return limited;
  const mill = millOf(user);
  if (!mill) return NextResponse.json({ error: "No mill on this account" }, { status: 400 });
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return NextResponse.json({ error: "Choose the 5 exports (CSV or Excel) for one month" }, { status: 400 });
  if (files.some((f) => f.size > 5_000_000)) return NextResponse.json({ error: "Each file must be under 5 MB" }, { status: 400 });
  try {
    const all = await Promise.all(files.map(async (f) => ({ filename: f.name, content: Buffer.from(await f.arrayBuffer()) })));
    const pdfs = all.filter((f) => isPdf(f.content));
    let pdfCerts: { rows: CertRow[]; pdfs: typeof pdfs } | undefined;
    if (pdfs.length) {
      // Lab-certificate PDFs need the values the mill confirmed (from POST /api/datapacks/extract).
      let raw: unknown;
      try { raw = JSON.parse(String(form.get("labCerts") ?? "[]")); } catch { return NextResponse.json({ error: "Confirmed certificates are not valid JSON" }, { status: 400 }); }
      const parsed = ConfirmedCerts.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const row = typeof issue.path[0] === "number" ? `Certificate row ${issue.path[0] + 1}: ` : "";
        return NextResponse.json({ error: row + issue.message }, { status: 400 });
      }
      const names = new Set(pdfs.map((p) => p.filename));
      if (parsed.data.some((r) => !names.has(r.Source_PDF))) return NextResponse.json({ error: "Every confirmed certificate must come from an uploaded PDF" }, { status: 400 });
      pdfCerts = { rows: parsed.data, pdfs };
    }
    const { month, result } = importPack(mill.id, all.filter((f) => !isPdf(f.content)), "mill", pdfCerts);
    return NextResponse.json({ ok: true, month, openIssues: result.openBlocking });
  } catch (err) {
    if (err instanceof PackError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
