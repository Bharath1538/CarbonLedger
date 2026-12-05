import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { extractCerts, isPdf, type CertRow } from "@/lib/datapack/pdfcert";
import { rateLimit } from "@/lib/rateLimit";

// Step 1 of a PDF lab-certificate import: an LLM on Groq proposes values; nothing is stored here.
// The mill reviews them on screen and sends the confirmed rows with the pack to POST /api/datapacks.
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "pdf"); // each PDF is a paid Groq call
  if (limited) return limited;
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return NextResponse.json({ error: "Choose at least one PDF lab certificate" }, { status: 400 });
  if (files.length > 30) return NextResponse.json({ error: "At most 30 PDFs at a time" }, { status: 400 });
  if (files.some((f) => f.size > 5_000_000)) return NextResponse.json({ error: "Each file must be under 5 MB" }, { status: 400 });
  const pdfs = await Promise.all(files.map(async (f) => ({ name: f.name, content: Buffer.from(await f.arrayBuffer()) })));
  const notPdf = pdfs.filter((p) => !isPdf(p.content)).map((p) => p.name);
  if (notPdf.length) return NextResponse.json({ error: `Not a PDF: ${notPdf.join(", ")}` }, { status: 400 });

  // One at a time: in parallel, Groq's per-minute token limit turns most of a batch away.
  const rows: CertRow[] = [];
  for (const p of pdfs) {
    try {
      rows.push(...await extractCerts(p.content, p.name));
    } catch (err) {
      // An unreadable PDF still gets a row, so the mill can type its values in by hand.
      rows.push({ Cert_No: "", Material_Code: "", Lot: "", Sample_Date: "", Carbon: "", Basis: "pct", Lab: "", Source_PDF: p.name,
        Extraction_Note: `Not read automatically (${(err as Error).message}). Enter the values from the PDF.` });
    }
  }
  return NextResponse.json({ rows });
}
