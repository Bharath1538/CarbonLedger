// Accounts, sessions and role checks. Passwords: bcrypt (bcryptjs). Sessions: a random token in an
// HTTP-only cookie; the database keeps only its SHA-256, so a copied database gives no working session.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "./db";

export type Role = "mill" | "verifier" | "importer" | "admin";
export interface User { id: number; email: string; name: string; role: Role; mill_id: number | null; importer_id: number | null }

export const SESSION_COOKIE = "cl_session";
const SESSION_DAYS = 7;
const sha256 = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export const hashPassword = (password: string) => bcrypt.hash(password, 12);
// A fixed hash to compare against when the email is unknown, so both cases take the same time.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

/** The user if email and password match; null otherwise (same answer and timing for unknown emails). */
export async function checkPassword(email: string, password: string): Promise<User | null> {
  const row = db().prepare("SELECT * FROM users WHERE email = ?").get(email.trim().toLowerCase()) as (User & { password_hash: string }) | undefined;
  const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) return null;
  const { password_hash: _hash, ...user } = row; // eslint-disable-line @typescript-eslint/no-unused-vars
  return user;
}

/** Start a session and set its cookie on the response. */
export function startSession(res: NextResponse, userId: number) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  db().prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());
  db().prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), userId, expires.toISOString());
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires });
}

export async function endSession(res: NextResponse) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

/** The logged-in user, from the session cookie (pages and API routes). */
export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = db().prepare(`SELECT u.id, u.email, u.name, u.role, u.mill_id, u.importer_id FROM sessions s JOIN users u ON u.id = s.user_id
                            WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), new Date().toISOString()) as User | undefined;
  return row ?? null;
}

/** For API routes: the user if they have one of these roles, otherwise a 401/403 response to return. */
export async function requireRole(...roles: Role[]): Promise<User | NextResponse> {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  if (!roles.includes(user.role)) return NextResponse.json({ error: "Not allowed for your account" }, { status: 403 });
  return user;
}

/** Mills a verifier reviews. */
export const verifierMillIds = (userId: number) =>
  (db().prepare("SELECT mill_id FROM verifier_mills WHERE user_id = ?").all(userId) as { mill_id: number }[]).map((r) => r.mill_id);

/** Can this user see this mill's data? Its own mill, a verifier assigned to it, or an admin. */
export function canSeeMill(user: User, millId: number): boolean {
  return user.role === "admin" || (user.role === "mill" && user.mill_id === millId)
    || (user.role === "verifier" && verifierMillIds(user.id).includes(millId));
}

export const HOME_FOR: Record<Role, string> = { mill: "/mill", verifier: "/verifier", importer: "/importer", admin: "/provider" };

/** The mill a mill user belongs to. */
export const millOf = (u: User) => (u.role === "mill" && u.mill_id ? { id: u.mill_id } : undefined);
