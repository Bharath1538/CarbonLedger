import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import fs from "node:fs";
import path from "node:path";

// Download one of the committed December sample exports (to upload on the Mill screen).
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const user = await requireRole("mill", "admin");
  if (user instanceof NextResponse) return user;
  const { name } = await params;
  if (!/^kaveri_[a-z_]+_2026-12\.csv$/.test(name)) return new Response("Not found", { status: 404 });
  const file = path.join(process.cwd(), "sample-data", "2026-12", name);
  if (!fs.existsSync(file)) return new Response("Not found", { status: 404 });
  return new Response(fs.readFileSync(file), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
  });
}
