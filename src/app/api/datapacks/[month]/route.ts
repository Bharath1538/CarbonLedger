import { canSeeMill, requireRole } from "@/lib/auth";
import { NextResponse } from "next/server";
import { computeForPack, filesFor, packByMonth, resolutionsFor } from "@/lib/datapack/store";

export const dynamic = "force-dynamic";

// Full month view: mass balance with traceable rows, issues + decisions, cross-checks, source files.
export async function GET(req: Request, { params }: { params: Promise<{ month: string }> }) {
  const user = await requireRole("mill", "verifier", "admin");
  if (user instanceof NextResponse) return user;
  const { month } = await params;
  const millId = user.role === "mill" ? user.mill_id : Number(new URL(req.url).searchParams.get("mill"));
  if (!millId || !canSeeMill(user, millId)) return NextResponse.json({ error: "Not allowed for your account" }, { status: 403 });
  const pack = packByMonth(millId, month);
  if (!pack) return NextResponse.json({ error: `No data pack for ${month}` }, { status: 404 });
  const { result } = computeForPack(pack.id);
  return NextResponse.json({ month, importedAt: pack.created_at, files: filesFor(pack.id), resolutions: resolutionsFor(pack.id), result });
}
