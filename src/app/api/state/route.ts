import { NextResponse } from "next/server";
import { getState } from "@/lib/queries";
import { requireRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

// What the signed-in user may see (see getState).
export async function GET() {
  const user = await requireRole("mill", "verifier", "importer", "admin");
  if (user instanceof NextResponse) return user;
  return NextResponse.json(getState(user));
}
