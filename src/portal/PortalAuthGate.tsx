import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { listPortalSites, type PortalSite } from "./portal-data";

type State = "loading" | "signed-out" | "no-access" | "ready";

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 px-4 py-16 text-slate-950">
      <div className="mx-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        {children}
      </div>
    </div>
  );
}

export default function PortalAuthGate({
  children,
}: {
  children: (sites: PortalSite[], email: string) => ReactNode;
}) {
  const [state, setState] = useState<State>("loading");
  const [sites, setSites] = useState<PortalSite[]>([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function refresh() {
      try {
        const { data, error } = await supabase.auth.getUser();
        if (!mounted) return;
        if (error || !data.user) {
          setState("signed-out");
          return;
        }
        setEmail(data.user.email || "");
        // RLS geeft uitsluitend de websites terug waar dit account actief toegang toe heeft.
        const available = await listPortalSites();
        if (!mounted) return;
        setSites(available);
        setState(available.length ? "ready" : "no-access");
      } catch {
        if (mounted) {
          setMessage("Je sessie kon niet worden gecontroleerd. Log opnieuw in.");
          setState("signed-out");
        }
      }
    }
    void refresh();
    const { data: listener } = supabase.auth.onAuthStateChange(() => {
      setTimeout(() => {
        if (mounted) void refresh();
      }, 0);
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    setPassword("");
    setBusy(false);
    if (error) setMessage("Inloggen is niet gelukt. Controleer je e-mailadres en wachtwoord.");
  }

  if (state === "ready") return <>{children(sites, email)}</>;
  if (state === "loading")
    return (
      <Shell>
        <p className="text-sm font-semibold text-slate-600" role="status">
          Portaal laden…
        </p>
      </Shell>
    );
  if (state === "no-access")
    return (
      <Shell>
        <h1 className="text-2xl font-bold">Nog geen toegang</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          Dit account is nog niet aan een bedrijf gekoppeld. Neem contact op met Vedantix via
          info@vedantix.nl.
        </p>
        <button
          type="button"
          className="mt-5 w-full rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white"
          onClick={() => supabase.auth.signOut()}
        >
          Uitloggen
        </button>
      </Shell>
    );

  const input =
    "w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200";
  return (
    <Shell>
      <form className="space-y-4" onSubmit={signIn}>
        <div>
          <span className="text-xs font-semibold uppercase tracking-[.16em] text-slate-400">
            Vedantix klantenportaal
          </span>
          <h1 className="mt-2 text-2xl font-bold">Inloggen</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Log in met hetzelfde account als voor het beheer van je website.
          </p>
        </div>
        <label className="block text-sm font-semibold text-slate-700" htmlFor="portal-email">
          E-mailadres
        </label>
        <input
          className={input}
          id="portal-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          disabled={busy}
        />
        <label className="block text-sm font-semibold text-slate-700" htmlFor="portal-password">
          Wachtwoord
        </label>
        <input
          className={input}
          id="portal-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          disabled={busy}
        />
        <button
          className="w-full rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          type="submit"
          disabled={busy}
        >
          {busy ? "Even geduld…" : "Inloggen"}
        </button>
        <p className="text-xs leading-5 text-slate-500">
          Wachtwoord vergeten? Gebruik “Wachtwoord vergeten” op de beheerpagina van je eigen
          website, of mail info@vedantix.nl.
        </p>
        {message && (
          <p className="text-sm text-red-600" role="status">
            {message}
          </p>
        )}
      </form>
    </Shell>
  );
}
