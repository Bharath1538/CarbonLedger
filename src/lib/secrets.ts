// Encrypts ERP credentials (API keys, passwords, tokens) before they are stored, with AES-256-GCM.
// The key comes from CL_SECRET_KEY (32 random bytes, base64), kept outside the database:
//   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
import crypto from "node:crypto";

const PREFIX = "enc:v1:";
let cached: Buffer | undefined;

function key(): Buffer {
  if (cached) return cached;
  const raw = (process.env.CL_SECRET_KEY ?? "").trim();
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) {
    throw new Error("CL_SECRET_KEY is missing or not 32 bytes (base64). Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\" and put it in .env.local");
  }
  return (cached = k);
}

export const isEncrypted = (stored: string) => stored.startsWith(PREFIX);

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(":");
}

/** Decrypts a stored value; a value saved before encryption existed is returned as is. */
export function decrypt(stored: string): string {
  if (!isEncrypted(stored)) return stored;
  const [iv, tag, data] = stored.slice(PREFIX.length).split(":").map((p) => Buffer.from(p, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}
