import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  KanbanSquare,
  List,
  LogOut,
  Mail,
  MessageCircle,
  NotebookPen,
  Phone,
  Plus,
  RefreshCw,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  CLIENT_LEAD_STAGES,
  OPEN_STAGES,
  SOURCE_LABELS,
  STAGE_LABELS,
  addLeadNote,
  createManualClientLead,
  euro,
  formatDateTime,
  listClientLeads,
  listLeadActivities,
  listSiteMembers,
  summarizeLeads,
  updateClientLead,
  whatsappLink,
  type ClientLead,
  type ClientLeadActivity,
  type ClientLeadStage,
  type LeadUpdate,
  type PortalSite,
  type SiteMember,
} from "./portal-data";

const STAGE_TONE: Record<ClientLeadStage, string> = {
  NEW: "bg-sky-50 text-sky-700 ring-sky-100",
  FOLLOW_UP: "bg-indigo-50 text-indigo-700 ring-indigo-100",
  REACHED: "bg-violet-50 text-violet-700 ring-violet-100",
  APPOINTMENT: "bg-amber-50 text-amber-700 ring-amber-100",
  QUOTE_SENT: "bg-orange-50 text-orange-700 ring-orange-100",
  WON: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  LOST: "bg-rose-50 text-rose-700 ring-rose-100",
};

function StageBadge({ stage }: { stage: ClientLeadStage }) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${STAGE_TONE[stage]}`}
    >
      {STAGE_LABELS[stage]}
    </span>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

function toLocalInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function tomorrowAt(hour: number) {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function activityText(activity: ClientLeadActivity, members: SiteMember[]) {
  const meta = activity.metadata || {};
  switch (activity.activity_type) {
    case "CREATED":
      return `Lead binnengekomen via ${SOURCE_LABELS[(meta["source"] as keyof typeof SOURCE_LABELS) || "OTHER"] || "onbekend"}`;
    case "STAGE_CHANGED":
      return `Status: ${STAGE_LABELS[meta["from"] as ClientLeadStage] || "—"} → ${STAGE_LABELS[meta["to"] as ClientLeadStage] || "—"}`;
    case "QUOTE_SET":
      return `Offertebedrag: ${euro(meta["amount_excl_vat"] === null ? null : Number(meta["amount_excl_vat"]))} excl. btw`;
    case "ASSIGNED":
      return `Toegewezen aan ${members.find((m) => m.user_id === meta["user_id"])?.email || (meta["user_id"] ? "medewerker" : "niemand")}`;
    case "NEXT_ACTION":
      return `Volgende actie ${meta["at"] ? formatDateTime(String(meta["at"])) : "verwijderd"}${activity.body ? `: ${activity.body}` : ""}`;
    case "CONTACTED":
      return `Contact vastgelegd${activity.body ? `: ${activity.body}` : ""}`;
    default:
      return activity.body || "Notitie";
  }
}

function LeadDetail({
  lead,
  members,
  onClose,
  onSaved,
}: {
  lead: ClientLead;
  members: SiteMember[];
  onClose: () => void;
  onSaved: (lead: ClientLead) => void;
}) {
  const [activities, setActivities] = useState<ClientLeadActivity[]>([]);
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState(lead.quote_amount_excl_vat?.toString() || "");
  const [actionAt, setActionAt] = useState(toLocalInput(lead.next_action_at));
  const [actionNote, setActionNote] = useState(lead.next_action_note || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadActivities = useCallback(() => {
    listLeadActivities(lead.id)
      .then(setActivities)
      .catch(() => setActivities([]));
  }, [lead.id]);
  useEffect(() => {
    loadActivities();
    setQuote(lead.quote_amount_excl_vat?.toString() || "");
    setActionAt(toLocalInput(lead.next_action_at));
    setActionNote(lead.next_action_note || "");
  }, [lead, loadActivities]);

  async function save(patch: LeadUpdate) {
    setBusy(true);
    setError("");
    try {
      onSaved(await updateClientLead(lead.id, patch));
      loadActivities();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Opslaan mislukt.");
    } finally {
      setBusy(false);
    }
  }

  async function logContact(type: "NOTE" | "CONTACTED") {
    if (type === "NOTE" && !note.trim()) return;
    setBusy(true);
    setError("");
    try {
      await addLeadNote(lead.id, note, type);
      setNote("");
      if (type === "CONTACTED") {
        onSaved(
          await updateClientLead(lead.id, {
            last_contacted_at: new Date().toISOString(),
            ...(lead.stage === "NEW" || lead.stage === "FOLLOW_UP"
              ? { stage: "REACHED" as const }
              : {}),
          }),
        );
      }
      loadActivities();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Opslaan mislukt.");
    } finally {
      setBusy(false);
    }
  }

  const wa = whatsappLink(lead.phone);
  const answers = Object.entries(lead.answers || {}).filter(([, v]) => v !== null && v !== "");
  const button =
    "inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold disabled:opacity-50";

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/30" onClick={onClose}>
      <aside
        className="h-full w-full max-w-3xl overflow-y-auto bg-slate-50 p-4 sm:p-6"
        onClick={(e) => e.stopPropagation()}
        aria-label="Leaddetails"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-950">
              {lead.name || lead.email || lead.phone}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              {lead.interest && (
                <span className="rounded-full bg-sky-50 px-2 py-0.5 font-semibold text-sky-700">
                  {lead.interest}
                </span>
              )}
              {lead.city && <span>{lead.city}</span>}
              <span>Binnengekomen {formatDateTime(lead.created_at)}</span>
              <span># {lead.lead_number}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-white"
            aria-label="Sluiten"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <Card className="mt-4">
          <div className="flex flex-wrap gap-2">
            {lead.phone && (
              <a
                className={`${button} bg-blue-600 text-white`}
                href={`tel:${lead.phone.replace(/\s/g, "")}`}
              >
                <Phone className="h-4 w-4" />
                Bellen · {lead.phone}
              </a>
            )}
            {wa && (
              <a
                className={`${button} bg-emerald-600 text-white`}
                href={wa}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp
              </a>
            )}
            {lead.email && (
              <a
                className={`${button} border border-slate-200 bg-white text-slate-700`}
                href={`mailto:${lead.email}`}
              >
                <Mail className="h-4 w-4" />
                E-mail
              </a>
            )}
            <button
              type="button"
              disabled={busy}
              className={`${button} border border-slate-200 bg-white text-slate-700`}
              onClick={() => logContact("CONTACTED")}
            >
              <CheckCircle2 className="h-4 w-4" />
              Contact vastleggen
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Bellen of een bericht openen registreert geen contact. Leg na het gesprek de uitkomst
            vast met “Contact vastleggen”.
          </p>
        </Card>

        <Card className="mt-4">
          <h3 className="text-sm font-semibold text-slate-900">Status van deze lead</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {CLIENT_LEAD_STAGES.map((stage) => (
              <button
                key={stage}
                type="button"
                disabled={busy || stage === lead.stage}
                onClick={() =>
                  save({
                    stage,
                    ...(stage === "LOST"
                      ? { lost_reason: window.prompt("Reden van verlies (optioneel)") || null }
                      : {}),
                  })
                }
                className={`rounded-xl px-2 py-2 text-xs font-semibold ring-1 transition ${stage === lead.stage ? "bg-blue-600 text-white ring-blue-600" : stage === "LOST" ? "bg-white text-rose-600 ring-rose-200 hover:bg-rose-50" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}
              >
                {STAGE_LABELS[stage]}
              </button>
            ))}
          </div>
          {lead.stage === "LOST" && lead.lost_reason && (
            <p className="mt-2 text-xs text-rose-600">Reden: {lead.lost_reason}</p>
          )}
        </Card>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Card>
            <h3 className="text-sm font-semibold text-slate-900">Aanvraag</h3>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Bron</dt>
                <dd className="text-right">
                  {SOURCE_LABELS[lead.source]}
                  {lead.campaign ? ` · ${lead.campaign}` : ""}
                </dd>
              </div>
              {lead.interest && (
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Interesse</dt>
                  <dd className="text-right">{lead.interest}</dd>
                </div>
              )}
              {answers.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="text-right">{String(v)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Toestemming contact</dt>
                <dd>{lead.consent_contact ? "Ja" : "Niet vastgelegd"}</dd>
              </div>
            </dl>
            {lead.message && (
              <p className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
                {lead.message}
              </p>
            )}
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-slate-900">Contactgegevens</h3>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Telefoon</dt>
                <dd>{lead.phone || "Onbekend"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">E-mail</dt>
                <dd className="break-all text-right">{lead.email || "Onbekend"}</dd>
              </div>
              {lead.company_name && (
                <div className="flex justify-between gap-4">
                  <dt className="text-slate-500">Bedrijf</dt>
                  <dd>{lead.company_name}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Adres</dt>
                <dd>{[lead.postal_code, lead.city].filter(Boolean).join(" ") || "Onbekend"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Laatste contact</dt>
                <dd>{formatDateTime(lead.last_contacted_at)}</dd>
              </div>
            </dl>
          </Card>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <Card>
            <h3 className="text-sm font-semibold text-slate-900">Volgende actie</h3>
            <p className="mt-1 text-xs text-slate-500">
              {lead.next_action_at
                ? `Gepland: ${formatDateTime(lead.next_action_at)}`
                : "Er staat nog geen vervolgactie gepland."}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                className="rounded-lg bg-blue-50 px-2 py-1.5 text-xs font-semibold text-blue-700"
                onClick={() =>
                  save({
                    next_action_at: new Date(Date.now() + 3_600_000).toISOString(),
                    next_action_note: "Bellen",
                  })
                }
              >
                Over 1 uur bellen
              </button>
              <button
                type="button"
                disabled={busy}
                className="rounded-lg bg-blue-50 px-2 py-1.5 text-xs font-semibold text-blue-700"
                onClick={() => save({ next_action_at: tomorrowAt(10), next_action_note: "Bellen" })}
              >
                Morgen 10:00
              </button>
            </div>
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                save({
                  next_action_at: actionAt ? new Date(actionAt).toISOString() : null,
                  next_action_note: actionNote.trim() || null,
                });
              }}
            >
              <input
                type="datetime-local"
                className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                value={actionAt}
                onChange={(e) => setActionAt(e.target.value)}
              />
              <input
                className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                placeholder="Wat moet er gebeuren?"
                maxLength={300}
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-700"
              >
                Andere actie plannen
              </button>
            </form>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-slate-900">Verantwoordelijke</h3>
            <p className="mt-1 text-xs text-slate-500">Wie volgt deze lead op?</p>
            <select
              className="mt-3 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm"
              disabled={busy}
              value={lead.assigned_to || ""}
              onChange={(e) => save({ assigned_to: e.target.value || null })}
            >
              <option value="">Niet toegewezen</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.email}
                </option>
              ))}
            </select>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-slate-900">Offerte</h3>
            <p className="mt-1 text-xs text-slate-500">
              Leg het offertebedrag vast; dan telt het mee in je resultaten.
            </p>
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const amount =
                  quote.trim() === "" ? null : Number(quote.replace(/\./g, "").replace(",", "."));
                if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
                  setError("Vul een geldig bedrag in.");
                  return;
                }
                save({
                  quote_amount_excl_vat: amount,
                  ...(amount !== null && OPEN_STAGES.includes(lead.stage)
                    ? { stage: "QUOTE_SENT" as const }
                    : {}),
                });
              }}
            >
              <label className="text-xs font-semibold text-slate-600" htmlFor="quote-amount">
                Bedrag excl. btw
              </label>
              <input
                id="quote-amount"
                inputMode="decimal"
                className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                placeholder="€ 0"
                value={quote}
                onChange={(e) => setQuote(e.target.value)}
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white"
              >
                Offerte verstuurd
              </button>
            </form>
          </Card>
        </div>

        <Card className="mt-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <NotebookPen className="h-4 w-4" />
            Notities en geschiedenis
          </h3>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void logContact("NOTE");
            }}
          >
            <input
              className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="Notitie toevoegen…"
              maxLength={4000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button
              type="submit"
              disabled={busy || !note.trim()}
              className="rounded-lg bg-slate-950 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              Opslaan
            </button>
          </form>
          <ol className="mt-4 space-y-3">
            {activities.map((a) => (
              <li key={a.id} className="flex gap-3 text-sm">
                <span
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-300"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-slate-800">{activityText(a, members)}</p>
                  <p className="text-xs text-slate-400">{formatDateTime(a.created_at)}</p>
                </div>
              </li>
            ))}
            {!activities.length && (
              <li className="text-sm text-slate-400">Nog geen geschiedenis.</li>
            )}
          </ol>
        </Card>
        {error && (
          <p className="mt-3 text-sm text-red-600" role="alert">
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}

function NewLeadDialog({
  siteSlug,
  onClose,
  onCreated,
}: {
  siteSlug: string;
  onClose: () => void;
  onCreated: (lead: ClientLead) => void;
}) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", interest: "", message: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim() && !form.phone.trim() && !form.email.trim()) {
      setError("Vul minimaal een naam, telefoon of e-mail in.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onCreated(await createManualClientLead(siteSlug, form));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Aanmaken mislukt.");
      setBusy(false);
    }
  }
  const input = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm";
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/30 p-4"
      onClick={onClose}
    >
      <form
        className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <h2 className="text-lg font-bold">Nieuwe lead</h2>
        <input
          className={input}
          placeholder="Naam"
          value={form.name}
          onChange={set("name")}
          maxLength={160}
        />
        <input
          className={input}
          placeholder="Telefoon"
          value={form.phone}
          onChange={set("phone")}
          maxLength={40}
        />
        <input
          className={input}
          type="email"
          placeholder="E-mail"
          value={form.email}
          onChange={set("email")}
          maxLength={254}
        />
        <input
          className={input}
          placeholder="Interesse (bijv. warmtepomp)"
          value={form.interest}
          onChange={set("interest")}
          maxLength={200}
        />
        <textarea
          className={input}
          placeholder="Notitie of vraag"
          rows={3}
          value={form.message}
          onChange={set("message")}
          maxLength={4000}
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600"
          >
            Annuleren
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-slate-950 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            Lead toevoegen
          </button>
        </div>
      </form>
    </div>
  );
}

export default function ClientPortal({ sites, email }: { sites: PortalSite[]; email: string }) {
  const [siteSlug, setSiteSlug] = useState(sites[0]!.slug);
  const [leads, setLeads] = useState<ClientLead[]>([]);
  const [members, setMembers] = useState<SiteMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<"results" | "list" | "board">("list");
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState<"OPEN" | "ALL" | ClientLeadStage>("OPEN");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [rows, people] = await Promise.all([
        listClientLeads(siteSlug),
        listSiteMembers(siteSlug),
      ]);
      setLeads(rows);
      setMembers(people);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Laden mislukt.");
    } finally {
      setLoading(false);
    }
  }, [siteSlug]);
  useEffect(() => {
    void load();
  }, [load]);

  const site = sites.find((s) => s.slug === siteSlug)!;
  const stats = useMemo(() => summarizeLeads(leads), [leads]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return leads.filter((lead) => {
      if (stageFilter === "OPEN" && !OPEN_STAGES.includes(lead.stage)) return false;
      if (stageFilter !== "OPEN" && stageFilter !== "ALL" && lead.stage !== stageFilter)
        return false;
      if (!q) return true;
      return [lead.name, lead.email, lead.phone, lead.city, lead.lead_number, lead.interest].some(
        (v) => v?.toLowerCase().includes(q),
      );
    });
  }, [leads, query, stageFilter]);
  const selected = leads.find((l) => l.id === selectedId) || null;
  const replaceLead = (lead: ClientLead) =>
    setLeads((all) => all.map((l) => (l.id === lead.id ? lead : l)));
  const nav = (id: typeof view, label: string, Icon: typeof List) => (
    <button
      type="button"
      onClick={() => setView(id)}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold ${view === id ? "bg-blue-600 text-white" : "text-slate-300 hover:bg-white/5"}`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950 lg:flex">
      <aside className="flex flex-col gap-4 bg-slate-950 p-4 text-white lg:min-h-screen lg:w-64">
        <div className="text-lg font-bold">Vedantix</div>
        {sites.length > 1 ? (
          <select
            aria-label="Bedrijf"
            className="rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold"
            value={siteSlug}
            onChange={(e) => {
              setSiteSlug(e.target.value);
              setSelectedId(null);
            }}
          >
            {sites.map((s) => (
              <option key={s.slug} value={s.slug} className="text-slate-950">
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold">{site.name}</div>
        )}
        <nav className="space-y-1">
          {nav("results", "Resultaten", BarChart3)}
          {nav("list", "Leads", List)}
          {nav("board", "Pipeline", KanbanSquare)}
        </nav>
        <div className="mt-auto space-y-2 text-xs text-slate-400">
          <p className="flex items-center gap-2">
            <UserRound className="h-3.5 w-3.5" />
            {email}
          </p>
          <button
            type="button"
            onClick={() => supabase.auth.signOut()}
            className="flex items-center gap-2 font-semibold text-slate-300 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Uitloggen
          </button>
        </div>
      </aside>

      <main className="flex-1 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.16em] text-slate-400">
              {site.name}
            </p>
            <h1 className="text-2xl font-bold">
              {view === "results" ? "Resultaten" : view === "board" ? "Pipeline" : "Leads"}
            </h1>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold"
            >
              <RefreshCw className="h-4 w-4" />
              Vernieuwen
            </button>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-3 py-2 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              Nieuwe lead
            </button>
          </div>
        </header>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Leads (30 dagen)", String(stats.total)],
            ["Bereikt", `${stats.reachedPct}%`],
            ["Afspraken", String(stats.appointments)],
            ["Gewonnen omzet", euro(stats.wonValue)],
            ["Acties te laat", String(stats.overdue)],
          ].map(([label, value]) => (
            <Card key={label}>
              <p className="text-xs text-slate-500">{label}</p>
              <p className="mt-1 text-2xl font-bold">{value}</p>
            </Card>
          ))}
        </div>

        {error && (
          <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {loading && (
          <p className="mt-4 text-sm text-slate-500" role="status">
            Leads laden…
          </p>
        )}

        {!loading && view === "results" && (
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Card>
              <h2 className="font-semibold">Pipeline nu</h2>
              <ul className="mt-3 space-y-2 text-sm">
                {CLIENT_LEAD_STAGES.map((stage) => (
                  <li key={stage} className="flex items-center justify-between">
                    <StageBadge stage={stage} />
                    <span className="font-semibold">
                      {leads.filter((l) => l.stage === stage).length}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <h2 className="font-semibold">Waarde</h2>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Openstaande offertes</dt>
                  <dd className="font-semibold">{euro(stats.openValue)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Gewonnen (30 dagen)</dt>
                  <dd className="font-semibold">{euro(stats.wonValue)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Deals gewonnen (30 dagen)</dt>
                  <dd className="font-semibold">{stats.won}</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-slate-400">
                Bedragen excl. btw, op basis van ingevulde offertebedragen.
              </p>
            </Card>
          </div>
        )}

        {!loading && view === "list" && (
          <Card className="mt-4 p-0">
            <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
              <label className="flex flex-1 items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm">
                <Search className="h-4 w-4 text-slate-400" />
                <input
                  className="w-full outline-none"
                  placeholder="Zoek op naam, telefoon, plaats of leadnummer…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value as typeof stageFilter)}
              >
                <option value="OPEN">Open leads</option>
                <option value="ALL">Alle leads</option>
                {CLIENT_LEAD_STAGES.map((s) => (
                  <option key={s} value={s}>
                    {STAGE_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <ul className="divide-y divide-slate-100">
              {filtered.map((lead) => {
                const late =
                  lead.next_action_at &&
                  new Date(lead.next_action_at) < new Date() &&
                  OPEN_STAGES.includes(lead.stage);
                return (
                  <li key={lead.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(lead.id)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">
                          {lead.name || lead.email || lead.phone}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {[
                            lead.interest,
                            lead.city,
                            SOURCE_LABELS[lead.source],
                            formatDateTime(lead.created_at),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      {lead.next_action_at && OPEN_STAGES.includes(lead.stage) && (
                        <span
                          className={`hidden items-center gap-1 text-xs sm:flex ${late ? "font-semibold text-red-600" : "text-slate-500"}`}
                        >
                          <CalendarClock className="h-3.5 w-3.5" />
                          {formatDateTime(lead.next_action_at)}
                        </span>
                      )}
                      <StageBadge stage={lead.stage} />
                      <ChevronRight className="h-4 w-4 text-slate-300" />
                    </button>
                  </li>
                );
              })}
              {!filtered.length && (
                <li className="p-6 text-center text-sm text-slate-500">Geen leads gevonden.</li>
              )}
            </ul>
          </Card>
        )}

        {!loading && view === "board" && (
          <div className="mt-4 flex gap-3 overflow-x-auto pb-4">
            {CLIENT_LEAD_STAGES.map((stage) => {
              const column = leads.filter((l) => l.stage === stage);
              return (
                <section key={stage} className="w-64 shrink-0 rounded-2xl bg-slate-200/60 p-2">
                  <h2 className="flex items-center justify-between px-2 py-1 text-sm font-semibold">
                    <span>{STAGE_LABELS[stage]}</span>
                    <span className="text-slate-500">{column.length}</span>
                  </h2>
                  <div className="mt-2 space-y-2">
                    {column.slice(0, 50).map((lead) => (
                      <button
                        key={lead.id}
                        type="button"
                        onClick={() => setSelectedId(lead.id)}
                        className="w-full rounded-xl bg-white p-3 text-left shadow-sm hover:ring-2 hover:ring-blue-200"
                      >
                        <p className="truncate text-sm font-semibold">
                          {lead.name || lead.email || lead.phone}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {lead.interest || SOURCE_LABELS[lead.source]}
                        </p>
                        {lead.quote_amount_excl_vat !== null && (
                          <p className="mt-1 text-xs font-semibold text-slate-700">
                            {euro(lead.quote_amount_excl_vat)}
                          </p>
                        )}
                      </button>
                    ))}
                    {!column.length && (
                      <p className="px-2 py-4 text-center text-xs text-slate-500">Geen leads</p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>

      {selected && (
        <LeadDetail
          lead={selected}
          members={members}
          onClose={() => setSelectedId(null)}
          onSaved={replaceLead}
        />
      )}
      {creating && (
        <NewLeadDialog
          siteSlug={siteSlug}
          onClose={() => setCreating(false)}
          onCreated={(lead) => {
            setLeads((all) => [lead, ...all]);
            setCreating(false);
            setSelectedId(lead.id);
          }}
        />
      )}
    </div>
  );
}
