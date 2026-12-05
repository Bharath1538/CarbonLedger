import { NextResponse } from "next/server";
import { log } from "@/lib/db";
import { millOf, requireRole } from "@/lib/auth";
import { rateLimit } from "@/lib/rateLimit";
import { ConnectionError, ConnectionInput, discoverItems, discoverSavedSapItems } from "@/lib/connectors/connection";
import { suggestItemCodes } from "@/lib/ai/mapItems";
import { AiError } from "@/lib/ai/groq";

// Read the items Tally / SAP actually used, and ask the AI which material code each one is.
// Nothing is saved: the mill reviews the suggestions, then connects (which tests and saves the mapping).
export async function POST(req: Request) {
  const user = await requireRole("mill");
  if (user instanceof NextResponse) return user;
  const limited = rateLimit(req, "ai");
  if (limited) return limited;
  const id = millOf(user)?.id;
  if (!id) return NextResponse.json({ error: "No mill on this account" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  // "Sign in with SAP" keeps its tokens on the server, so the suggestion reads the saved connection.
  const viaSavedSap = body?.source === "sap" && body?.authType === "oauth";
  const parsed = viaSavedSap ? null : ConnectionInput.safeParse(body);
  if (parsed && !parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  try {
    const found = viaSavedSap ? await discoverSavedSapItems(id) : await discoverItems(id, parsed!.data!);
    if (!found.items.length) {
      return NextResponse.json({ error: `${found.source} has no stock movements between ${found.from} and ${found.to}` }, { status: 422 });
    }
    const suggestions = await suggestItemCodes(found.source, found.items);
    const mapped = suggestions.filter((s) => s.code).length;
    log(user.name, `AI suggested material codes for ${found.source} items: ${mapped} of ${suggestions.length} mapped, ${suggestions.filter((s) => s.warning).length} flagged by checks. The mill reviews each one before saving.`);
    return NextResponse.json({ source: found.source, from: found.from, to: found.to, suggestions });
  } catch (err) {
    if (err instanceof ConnectionError || err instanceof AiError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
}
