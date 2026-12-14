// Ontvangt leads voor klanten van Vedantix. De intake-sleutel bepaalt de website; de browser kiest die nooit zelf.
// Eén endpoint voor websiteformulieren nu, en straks voor Meta Lead Ads en WhatsApp.

export type IntakeRpc = (
  key: string,
  lead: Record<string, unknown>,
) => Promise<{ ok?: boolean; lead_number?: string; duplicate?: boolean; error?: string } | null>;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, x-vedantix-lead-key",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-max-age": "86400",
};
const FIELDS = [
  "name",
  "email",
  "phone",
  "company_name",
  "city",
  "postal_code",
  "interest",
  "message",
  "campaign",
  "source",
  "source_ref",
] as const;
const MAX_BODY = 32_768;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
const clean = (value: unknown, max: number) =>
  String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);

export function createClientLeadIntakeHandler(rpc: IntakeRpc) {
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "POST") return json({ error: "Methode niet toegestaan." }, 405);

    const key = clean(request.headers.get("x-vedantix-lead-key"), 200);
    if (!key) return json({ error: "Ontbrekende sleutel." }, 401);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: "Verzoek te groot." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      body = parsed;
    } catch {
      return json({ error: "Ongeldig verzoek." }, 400);
    }

    // Honeypot: echte bezoekers vullen dit verborgen veld nooit in.
    if (clean(body.website, 200)) return json({ ok: true });

    const lead: Record<string, unknown> = {};
    for (const field of FIELDS) {
      const value = clean(body[field], field === "message" ? 4000 : 200);
      if (value) lead[field] = value;
    }
    if (body.answers && typeof body.answers === "object" && !Array.isArray(body.answers))
      lead.answers = body.answers;
    lead.consent_contact = body.consent_contact === true;

    if (!lead.name && !lead.email && !lead.phone) {
      return json({ error: "Vul minimaal een naam, e-mailadres of telefoonnummer in." }, 400);
    }

    let result;
    try {
      result = await rpc(key, lead);
    } catch {
      return json({ error: "Opslaan mislukt." }, 500);
    }
    if (result?.ok)
      return json({ ok: true, lead_number: result.lead_number }, result.duplicate ? 200 : 201);
    if (result?.error === "unauthorized") return json({ error: "Ongeldige sleutel." }, 401);
    if (result?.error === "limited")
      return json({ error: "Te veel aanvragen. Probeer het later opnieuw." }, 429);
    if (result?.error === "invalid") return json({ error: "Ongeldige gegevens." }, 400);
    return json({ error: "Opslaan mislukt." }, 500);
  };
}
