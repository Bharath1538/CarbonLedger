import { NextResponse } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/rateLimit";
import { requireRole } from "@/lib/auth";
import { computeForPack, packByMonth } from "@/lib/datapack/store";
import { draftIssueNote } from "@/lib/ai/draftNote";
import { AiError } from "@/lib/ai/groq";

const Body = z.object({ key: z.string().min(3), action: z.string().min(2) });

// Draft the verifier note for one issue decision. Nothing is saved: the mill edits or approves the
// draft, and only then records the decision through /resolve.
export async function POST(req: Request, { params }: { params: Promise<{ month: string }> }) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "ai");
  if (limited) return limited;
  const { month } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const row = user.mill_id ? packByMonth(user.mill_id, month) : undefined;
  if (!row) return NextResponse.json({ error: `No data pack for ${month}` }, { status: 404 });
  try {
    const { pack } = computeForPack(row.id);
    const { note, facts } = await draftIssueNote(pack, parsed.data.key, parsed.data.action);
    return NextResponse.json({ note, facts });
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
}
