import { requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { packByMonth, resolveIssue, ResolveError } from "@/lib/datapack/store";

const Body = z.object({
  key: z.string().min(3),
  action: z.string().min(2),
  note: z.string().trim().max(300).default(""),
  noteSource: z.enum(["mill", "ai", "ai_edited"]).default("mill"),
});

// Mill records a decision on a data issue. Every decision is kept for the verifier.
export async function POST(req: Request, { params }: { params: Promise<{ month: string }> }) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const { month } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid decision" }, { status: 400 });
  const pack = user.mill_id ? packByMonth(user.mill_id, month) : undefined;
  if (!pack) return NextResponse.json({ error: `No data pack for ${month}` }, { status: 404 });
  try {
    const result = resolveIssue(pack.id, parsed.data.key, parsed.data.action, user.name, parsed.data.note, parsed.data.noteSource);
    return NextResponse.json({ ok: true, ready: result.ready, openIssues: result.openBlocking });
  } catch (err) {
    if (err instanceof ResolveError) return NextResponse.json({ error: err.message }, { status: 409 });
    throw err;
  }
}
