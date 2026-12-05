import { NextResponse } from "next/server";
import { z } from "zod";
import { checkPassword, HOME_FOR, startSession } from "@/lib/auth";

const Body = z.object({ email: z.string().max(200), password: z.string().max(200) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Enter your email and password" }, { status: 400 });
  const user = await checkPassword(parsed.data.email, parsed.data.password);
  if (!user) return NextResponse.json({ error: "Wrong email or password" }, { status: 401 });
  const res = NextResponse.json({ ok: true, redirect: HOME_FOR[user.role] });
  startSession(res, user.id);
  return res;
}
