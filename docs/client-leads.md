# Klantleads en klantenportaal

Klanten van Vedantix beheren hun eigen leads in het centrale klantenportaal op `https://vedantix.nl/portaal`.
Dit staat los van de interne Vedantix-salespipeline (`sales_leads`, `/admin/leads`).

## Rechten

- Toegang volgt de bestaande centrale websitetoegang: `public.can_manage_site(site_slug)`.
  Een klant die via **Klanttoegang** is uitgenodigd, ziet in het portaal precies de websites waar hij actief lid van is.
- Het Vedantix-platformbeheer (`site_auth_platform_admins`) ziet alle websites.
- Klanten kunnen leads lezen, handmatig toevoegen (bron `MANUAL`/`PHONE`) en de opvolgvelden wijzigen.
  `site_slug`, `lead_number`, `source`, `source_ref` en tijdstempels zijn kolom- en triggerbeschermd.
- Verwijderen kan alleen het platformbeheer.
- Statuswijzigingen, offertebedragen, toewijzingen en vervolgacties worden door de database gelogd in
  `client_lead_activities`, met de ingelogde gebruiker als actor. Klanten kunnen zelf alleen `NOTE` en `CONTACTED` toevoegen.
- Een verantwoordelijke moet actief lid zijn van dezelfde website.

## Intake

`POST /functions/v1/client-lead-intake` met header `x-vedantix-lead-key` en een JSON-body:
`name`, `email`, `phone`, `company_name`, `city`, `postal_code`, `interest`, `message`, `campaign`,
`source` (`WEBSITE`, `META`, `WHATSAPP`, `GOOGLE`, `OTHER`), `source_ref`, `answers` (object), `consent_contact` (boolean).

- De sleutel bepaalt de website; een `site_slug` in de body wordt genegeerd.
- Alleen een SHA-256-hash van de sleutel wordt opgeslagen. De volledige sleutel is eenmalig zichtbaar bij het aanmaken.
- `source_ref` voorkomt dubbele leads (bijv. het Meta lead-ID).
- Maximaal 500 intake-verzoeken per website per uur; daarna `429`.
- Een verborgen honeypotveld `website` geeft succes terug zonder iets op te slaan.

Sleutels worden beheerd in het Control Center onder **Klanten & verkoop → Klantleads & portaal**.

## Uitrollen

1. Pas migratie `20261214160000_client_leads.sql` toe op project `zxnexwqvoznmirajhgxj`.
2. Deploy edge function `client-lead-intake` met `verify_jwt = false` (zie `supabase/config.toml`).
   De functie gebruikt de bestaande `SUPABASE_URL` en `SUPABASE_SERVICE_ROLE_KEY`.
3. Merge de frontend; `/portaal` wordt met de gewone release uitgerold.
4. Maak per klant een intake-sleutel en koppel het websiteformulier.

## Tests

`npm ci --prefix tests/client-leads && npm test --prefix tests/client-leads` test de migratie (RLS, kolomrechten,
sleutelhashing, dedup, throttle en activiteitenlog) in PGlite en de intake-handler met een nep-RPC.

## Nog niet in deze versie

- Wachtwoordherstel vanuit het portaal zelf; klanten gebruiken nu het herstel op hun eigen websitebeheer.
- Meta Lead Ads-webhook en WhatsApp-opvolging (sluiten aan op dezelfde intake).
- Meldingen bij nieuwe leads en een wekelijkse briefing.
