import { supabase } from "@/lib/supabase";

export type ClientLeadStage =
  "NEW" | "FOLLOW_UP" | "REACHED" | "APPOINTMENT" | "QUOTE_SENT" | "WON" | "LOST";
export type ClientLeadSource =
  "WEBSITE" | "META" | "WHATSAPP" | "GOOGLE" | "PHONE" | "MANUAL" | "OTHER";
export type ClientLeadActivityType =
  "CREATED" | "NOTE" | "STAGE_CHANGED" | "CONTACTED" | "NEXT_ACTION" | "QUOTE_SET" | "ASSIGNED";

export const CLIENT_LEAD_STAGES: ClientLeadStage[] = [
  "NEW",
  "FOLLOW_UP",
  "REACHED",
  "APPOINTMENT",
  "QUOTE_SENT",
  "WON",
  "LOST",
];
export const OPEN_STAGES: ClientLeadStage[] = [
  "NEW",
  "FOLLOW_UP",
  "REACHED",
  "APPOINTMENT",
  "QUOTE_SENT",
];

export const STAGE_LABELS: Record<ClientLeadStage, string> = {
  NEW: "Nieuw",
  FOLLOW_UP: "In opvolging",
  REACHED: "Bereikt",
  APPOINTMENT: "Afspraak gepland",
  QUOTE_SENT: "Offerte verstuurd",
  WON: "Gewonnen",
  LOST: "Verloren",
};

export const SOURCE_LABELS: Record<ClientLeadSource, string> = {
  WEBSITE: "Website",
  META: "Facebook/Instagram",
  WHATSAPP: "WhatsApp",
  GOOGLE: "Google",
  PHONE: "Telefoon",
  MANUAL: "Handmatig",
  OTHER: "Overig",
};

export type PortalSite = { slug: string; name: string; origin: string };

export type ClientLead = {
  id: string;
  site_slug: string;
  lead_number: string;
  source: ClientLeadSource;
  campaign: string | null;
  stage: ClientLeadStage;
  name: string | null;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  city: string | null;
  postal_code: string | null;
  interest: string | null;
  message: string | null;
  answers: Record<string, unknown>;
  consent_contact: boolean;
  quote_amount_excl_vat: number | null;
  assigned_to: string | null;
  next_action_at: string | null;
  next_action_note: string | null;
  last_contacted_at: string | null;
  lost_reason: string | null;
  stage_updated_at: string;
  won_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ClientLeadActivity = {
  id: string;
  lead_id: string;
  activity_type: ClientLeadActivityType;
  body: string | null;
  metadata: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
};

export type SiteMember = { user_id: string; email: string };

export type LeadUpdate = Partial<
  Pick<
    ClientLead,
    | "stage"
    | "name"
    | "email"
    | "phone"
    | "company_name"
    | "city"
    | "postal_code"
    | "interest"
    | "message"
    | "quote_amount_excl_vat"
    | "assigned_to"
    | "next_action_at"
    | "next_action_note"
    | "last_contacted_at"
    | "lost_reason"
  >
>;

const LEAD_COLUMNS =
  "id, site_slug, lead_number, source, campaign, stage, name, email, phone, company_name, city, postal_code, interest, message, answers, consent_contact, quote_amount_excl_vat, assigned_to, next_action_at, next_action_note, last_contacted_at, lost_reason, stage_updated_at, won_at, created_at, updated_at";

function fail(error: { message?: string } | null, fallback: string): never {
  throw new Error(
    error?.message && !/jwt|token|policy|permission/i.test(error.message)
      ? error.message
      : fallback,
  );
}

export async function listPortalSites(): Promise<PortalSite[]> {
  const { data, error } = await supabase
    .from("site_auth_sites")
    .select("slug, name, origin")
    .eq("active", true)
    .order("name");
  if (error) fail(error, "Websites konden niet worden geladen.");
  return (data || []) as PortalSite[];
}

export async function listClientLeads(siteSlug: string): Promise<ClientLead[]> {
  const { data, error } = await supabase
    .from("client_leads")
    .select(LEAD_COLUMNS)
    .eq("site_slug", siteSlug)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) fail(error, "Leads konden niet worden geladen.");
  return (data || []).map((row) => ({
    ...row,
    quote_amount_excl_vat:
      row.quote_amount_excl_vat === null ? null : Number(row.quote_amount_excl_vat),
  })) as ClientLead[];
}

export async function listLeadActivities(leadId: string): Promise<ClientLeadActivity[]> {
  const { data, error } = await supabase
    .from("client_lead_activities")
    .select("id, lead_id, activity_type, body, metadata, created_by, created_at")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) fail(error, "Geschiedenis kon niet worden geladen.");
  return (data || []) as ClientLeadActivity[];
}

export async function listSiteMembers(siteSlug: string): Promise<SiteMember[]> {
  const { data, error } = await supabase.rpc("client_lead_site_members", { p_site_slug: siteSlug });
  if (error) return [];
  return (data || []) as SiteMember[];
}

export async function updateClientLead(id: string, patch: LeadUpdate): Promise<ClientLead> {
  const { data, error } = await supabase
    .from("client_leads")
    .update(patch)
    .eq("id", id)
    .select(LEAD_COLUMNS)
    .single();
  if (error || !data) fail(error, "Wijziging kon niet worden opgeslagen.");
  return {
    ...data,
    quote_amount_excl_vat:
      data.quote_amount_excl_vat === null ? null : Number(data.quote_amount_excl_vat),
  } as ClientLead;
}

export async function addLeadNote(
  leadId: string,
  body: string,
  type: "NOTE" | "CONTACTED" = "NOTE",
) {
  const { error } = await supabase
    .from("client_lead_activities")
    .insert({ lead_id: leadId, activity_type: type, body: body.trim() || null });
  if (error) fail(error, "Notitie kon niet worden opgeslagen.");
}

export async function createManualClientLead(
  siteSlug: string,
  lead: { name: string; email?: string; phone?: string; interest?: string; message?: string },
) {
  const { data, error } = await supabase
    .from("client_leads")
    .insert({
      site_slug: siteSlug,
      source: "MANUAL",
      name: lead.name.trim() || null,
      email: lead.email?.trim().toLowerCase() || null,
      phone: lead.phone?.trim() || null,
      interest: lead.interest?.trim() || null,
      message: lead.message?.trim() || null,
    })
    .select(LEAD_COLUMNS)
    .single();
  if (error || !data) fail(error, "Lead kon niet worden aangemaakt.");
  return data as ClientLead;
}

export function summarizeLeads(
  leads: ClientLead[],
  since = new Date(Date.now() - 30 * 86_400_000),
) {
  const recent = leads.filter((lead) => new Date(lead.created_at) >= since);
  const reached = recent.filter(
    (lead) =>
      lead.last_contacted_at ||
      ["REACHED", "APPOINTMENT", "QUOTE_SENT", "WON"].includes(lead.stage),
  );
  const appointments = recent.filter((lead) =>
    ["APPOINTMENT", "QUOTE_SENT", "WON"].includes(lead.stage),
  );
  const won = recent.filter((lead) => lead.stage === "WON");
  const wonValue = won.reduce((sum, lead) => sum + (lead.quote_amount_excl_vat || 0), 0);
  const openValue = leads
    .filter((lead) => lead.stage === "QUOTE_SENT")
    .reduce((sum, lead) => sum + (lead.quote_amount_excl_vat || 0), 0);
  const overdue = leads.filter(
    (lead) =>
      OPEN_STAGES.includes(lead.stage) &&
      lead.next_action_at &&
      new Date(lead.next_action_at) < new Date(),
  ).length;
  const pct = (n: number) => (recent.length ? Math.round((n / recent.length) * 100) : 0);
  return {
    total: recent.length,
    reachedPct: pct(reached.length),
    appointments: appointments.length,
    won: won.length,
    wonValue,
    openValue,
    overdue,
  };
}

export const euro = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("nl-NL", {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
      }).format(value);

export function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("nl-NL", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
}

export function whatsappLink(phone: string | null) {
  if (!phone) return null;
  let digits = phone.replace(/[^0-9+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = "31" + digits.slice(1);
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}
