import { NextResponse } from "next/server";
import { computeForPack, filesFor, packByMonth, resolutionsFor } from "@/lib/datapack/store";

export const dynamic = "force-dynamic";

// Full month view: mass balance with traceable rows, issues + decisions, cross-checks, source files.
export async function GET(_req: Request, { params }: { params: Promise<{ month: string }> }) {
  const { month } = await params;
  const pack = packByMonth(month);
  if (!pack) return NextResponse.json({ error: `No data pack for ${month}` }, { status: 404 });
  const { result } = computeForPack(pack.id);
  return NextResponse.json({ month, importedAt: pack.created_at, files: filesFor(pack.id), resolutions: resolutionsFor(pack.id), result });
}
