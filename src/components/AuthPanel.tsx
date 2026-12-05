"use client";

import { useState } from "react";
import { postJson } from "@/components/useAppState";

type Role = "mill" | "importer" | "verifier";
type Opt = { code: string; name: string };

const ROLES: { id: Role; title: string; text: string }[] = [
  { id: "mill", title: "Steel mill", text: "You export steel to the EU and supply the monthly data." },
  { id: "importer", title: "EU importer", text: "You import the steel and pay per verified tonne." },
  { id: "verifier", title: "Verifier", text: "You review mills' data. An admin assigns your mills." },
];

/** Sign in, or register a new mill, importer or verifier account. */
export default function AuthPanel({ millCountries, euCountries, startOn }: { millCountries: Opt[]; euCountries: Opt[]; startOn: "signin" | "register" }) {
  const [tab, setTab] = useState(startOn);
  const [role, setRole] = useState<Role>("mill");
  const [f, setF] = useState({ name: "", email: "", password: "", company: "", city: "", country: "IN", line1: "", postalCode: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  function pickRole(r: Role) {
    setRole(r);
    setF((x) => ({ ...x, country: r === "importer" ? "DE" : "IN" }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const body = tab === "signin" ? { email: f.email, password: f.password }
        : role === "verifier" ? { role, name: f.name, email: f.email, password: f.password }
        : role === "mill" ? { role, name: f.name, email: f.email, password: f.password, company: f.company, city: f.city, country: f.country }
        : { role, name: f.name, email: f.email, password: f.password, company: f.company, city: f.city, country: f.country, line1: f.line1, postalCode: f.postalCode };
      const res = await postJson(tab === "signin" ? "/api/auth/login" : "/api/auth/register", body);
      window.location.href = res.redirect; // full load so the server reads the new session
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const field = (id: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="flex flex-col gap-1"><span className="label">{label}</span>
      <input id={`auth-${id}`} className="input" value={f[id]} onChange={set(id)} required {...props} />
    </label>
  );

  return (
    <section className="card p-6" aria-label={tab === "signin" ? "Sign in" : "Register"}>
      <div role="tablist" className="mb-5 grid grid-cols-2 rounded-md border border-line bg-chip p-0.5 text-sm font-semibold">
        {(["signin", "register"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setError(null); }}
            className={`rounded px-3 py-1.5 ${tab === t ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
            {t === "signin" ? "Sign in" : "Register"}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {tab === "register" ? (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="label mb-1">I am a</legend>
              {ROLES.map((r) => (
                <label key={r.id} className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm"
                  style={{ borderColor: role === r.id ? "var(--accent)" : "var(--line)", background: role === r.id ? "var(--accent-soft)" : undefined }}>
                  <input type="radio" name="role" value={r.id} checked={role === r.id} onChange={() => pickRole(r.id)} className="mt-0.5" />
                  <span><b>{r.title}</b><span className="block text-muted">{r.text}</span></span>
                </label>
              ))}
            </fieldset>
            {field("name", "Your name", { autoComplete: "name" })}
            {role !== "verifier" ? (
              <>
                {field("company", role === "mill" ? "Mill (company) name" : "Company name", { autoComplete: "organization" })}
                <div className="grid grid-cols-2 gap-3">
                  {field("city", "City", { autoComplete: "address-level2" })}
                  <label className="flex flex-col gap-1"><span className="label">Country</span>
                    <select id="auth-country" className="input" value={f.country} onChange={set("country")}>
                      {(role === "mill" ? millCountries : euCountries).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                    </select>
                  </label>
                </div>
                {role === "importer" ? (
                  <div className="grid grid-cols-[1fr_8rem] gap-3">
                    {field("line1", "Street address", { autoComplete: "address-line1" })}
                    {field("postalCode", "Postal code", { autoComplete: "postal-code" })}
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
        {field("email", "Email", { type: "email", autoComplete: "email" })}
        {field("password", "Password", { type: "password", autoComplete: tab === "signin" ? "current-password" : "new-password", minLength: tab === "register" ? 10 : undefined })}
        {tab === "register" ? <p className="-mt-1 text-xs text-muted">At least 10 characters.</p> : null}
        {error ? <p role="alert" className="text-sm text-bad">{error}</p> : null}
        <button className="btn mt-1 w-full justify-center" disabled={busy}>
          {busy ? (tab === "signin" ? "Signing in…" : "Creating account…") : tab === "signin" ? "Sign in" : "Create account"}
        </button>
      </form>
    </section>
  );
}
