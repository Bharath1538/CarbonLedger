// One place for LLM calls (Groq, OpenAI-compatible API). Every caller follows the same rule:
// the model proposes, code checks the proposal, and a person confirms it before anything is used.
import { z } from "zod";

export const GROQ_MODEL = "openai/gpt-oss-120b"; // Groq production model with strict structured outputs

export class AiError extends Error {}

export const aiConfigured = () => Boolean(process.env.GROQ_API_KEY);

/** Ask for JSON that matches `schema` (strict structured output). Retries on Groq's per-minute limit. */
export async function groqJson<T>(opts: { name: string; system: string; user: string; schema: z.ZodType<T>; timeoutMs?: number }): Promise<T> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new AiError("GROQ_API_KEY is not set in .env.local");
  const jsonSchema = z.toJSONSchema(opts.schema) as Record<string, unknown>;
  delete jsonSchema.$schema; // Groq wants the bare schema
  const request = () => fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [{ role: "system", content: opts.system }, { role: "user", content: opts.user }],
      response_format: { type: "json_schema", json_schema: { name: opts.name, strict: true, schema: jsonSchema } },
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
  });
  let res = await request().catch((err: Error) => { throw new AiError(`Could not reach Groq: ${err.message}`); });
  // Groq's free tier has a per-minute limit: on 429, wait as told and retry.
  for (let attempt = 1; res.status === 429 && attempt <= 5; attempt++) {
    const wait = Math.min(Number(res.headers.get("retry-after")) || 5, 30);
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await request();
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new AiError(`Groq returned ${res.status}${body?.error?.message ? `: ${body.error.message}` : ""}`);
  let raw: unknown;
  try { raw = JSON.parse(body?.choices?.[0]?.message?.content ?? "null"); } catch { throw new AiError("Groq's answer was not valid JSON"); }
  const parsed = opts.schema.safeParse(raw);
  if (!parsed.success) throw new AiError(`Groq's answer did not match the ${opts.name} format`);
  return parsed.data;
}
