-- Klantleads: leads van klanten van Vedantix, zichtbaar in het centrale klantenportaal (/portaal).
-- Rechten volgen de bestaande centrale websitetoegang: public.can_manage_site(site_slug).
-- Herhaalbaar: alleen additieve objecten; bestaande tabellen en rijen worden niet gewijzigd.
-- Er wordt niets verstuurd en er worden geen intake-sleutels aangemaakt.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists client_leads_private;
revoke all on schema client_leads_private from public, anon, authenticated;
grant usage on schema client_leads_private to service_role;

-- Sleutels waarmee websites, Meta en (later) WhatsApp leads aanleveren. Alleen de hash wordt bewaard.
create table if not exists client_leads_private.intake_keys (
  id uuid primary key default gen_random_uuid(),
  site_slug text not null references public.site_auth_sites(slug) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint text not null check (length(key_hint) between 4 and 12),
  label text not null default 'Website' check (length(btrim(label)) between 1 and 80),
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists client_lead_intake_keys_site_idx on client_leads_private.intake_keys(site_slug, created_at desc);

create table if not exists client_leads_private.intake_limits (
  site_slug text not null,
  window_started timestamptz not null,
  attempts integer not null default 0,
  primary key (site_slug, window_started)
);

create table if not exists public.client_leads (
  id uuid primary key default gen_random_uuid(),
  site_slug text not null references public.site_auth_sites(slug) on delete cascade,
  lead_number text not null unique
    default ('L-' || upper(substr(encode(extensions.gen_random_bytes(5), 'hex'), 1, 7))),
  source text not null default 'MANUAL'
    check (source in ('WEBSITE','META','WHATSAPP','GOOGLE','PHONE','MANUAL','OTHER')),
  source_ref text check (source_ref is null or length(source_ref) <= 200),
  campaign text check (campaign is null or length(campaign) <= 200),
  stage text not null default 'NEW'
    check (stage in ('NEW','FOLLOW_UP','REACHED','APPOINTMENT','QUOTE_SENT','WON','LOST')),
  name text check (name is null or length(name) <= 160),
  email text check (email is null or (length(email) <= 254 and email = lower(btrim(email)))),
  phone text check (phone is null or length(phone) <= 40),
  company_name text check (company_name is null or length(company_name) <= 160),
  city text check (city is null or length(city) <= 120),
  postal_code text check (postal_code is null or length(postal_code) <= 12),
  interest text check (interest is null or length(interest) <= 200),
  message text check (message is null or length(message) <= 4000),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 16384),
  consent_contact boolean not null default false,
  quote_amount_excl_vat numeric(12,2) check (quote_amount_excl_vat is null or quote_amount_excl_vat >= 0),
  assigned_to uuid references auth.users(id) on delete set null,
  next_action_at timestamptz,
  next_action_note text check (next_action_note is null or length(next_action_note) <= 300),
  last_contacted_at timestamptz,
  lost_reason text check (lost_reason is null or length(lost_reason) <= 300),
  stage_updated_at timestamptz not null default now(),
  won_at timestamptz,
  lost_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (name is not null or email is not null or phone is not null)
);
create unique index if not exists client_leads_source_ref_once
  on public.client_leads(site_slug, source, source_ref) where source_ref is not null;
create index if not exists client_leads_site_stage_idx on public.client_leads(site_slug, stage, created_at desc);
create index if not exists client_leads_site_next_action_idx on public.client_leads(site_slug, next_action_at nulls last);

create table if not exists public.client_lead_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.client_leads(id) on delete cascade,
  site_slug text not null references public.site_auth_sites(slug) on delete cascade,
  activity_type text not null
    check (activity_type in ('CREATED','NOTE','STAGE_CHANGED','CONTACTED','NEXT_ACTION','QUOTE_SET','ASSIGNED')),
  body text check (body is null or length(body) <= 4000),
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists client_lead_activities_lead_idx on public.client_lead_activities(lead_id, created_at desc);

-- Tijdstempels en activiteitenlog worden door de database bijgehouden, niet door de browser.
create or replace function client_leads_private.before_lead_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.site_slug := old.site_slug;
    new.lead_number := old.lead_number;
    new.source := old.source;
    new.source_ref := old.source_ref;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := now();
    if new.stage is distinct from old.stage then
      new.stage_updated_at := now();
      new.won_at := case when new.stage = 'WON' then now() else null end;
      new.lost_at := case when new.stage = 'LOST' then now() else null end;
      if new.stage <> 'LOST' then new.lost_reason := null; end if;
      if old.stage in ('NEW','FOLLOW_UP') and new.stage not in ('NEW','FOLLOW_UP','LOST') then
        new.last_contacted_at := coalesce(new.last_contacted_at, now());
      end if;
    end if;
  else
    new.created_by := auth.uid();
    new.stage_updated_at := now();
    new.created_at := now();
    new.updated_at := now();
    if new.stage = 'WON' then new.won_at := now(); end if;
    if new.stage = 'LOST' then new.lost_at := now(); end if;
  end if;
  return new;
end $$;

create or replace function client_leads_private.after_lead_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    insert into public.client_lead_activities(lead_id, site_slug, activity_type, body, metadata, created_by)
    values (new.id, new.site_slug, 'CREATED', null, jsonb_build_object('source', new.source), actor);
    return new;
  end if;
  if new.stage is distinct from old.stage then
    insert into public.client_lead_activities(lead_id, site_slug, activity_type, metadata, created_by)
    values (new.id, new.site_slug, 'STAGE_CHANGED', jsonb_build_object('from', old.stage, 'to', new.stage), actor);
  end if;
  if new.quote_amount_excl_vat is distinct from old.quote_amount_excl_vat then
    insert into public.client_lead_activities(lead_id, site_slug, activity_type, metadata, created_by)
    values (new.id, new.site_slug, 'QUOTE_SET', jsonb_build_object('amount_excl_vat', new.quote_amount_excl_vat), actor);
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    insert into public.client_lead_activities(lead_id, site_slug, activity_type, metadata, created_by)
    values (new.id, new.site_slug, 'ASSIGNED', jsonb_build_object('user_id', new.assigned_to), actor);
  end if;
  if new.next_action_at is distinct from old.next_action_at or new.next_action_note is distinct from old.next_action_note then
    insert into public.client_lead_activities(lead_id, site_slug, activity_type, body, metadata, created_by)
    values (new.id, new.site_slug, 'NEXT_ACTION', new.next_action_note, jsonb_build_object('at', new.next_action_at), actor);
  end if;
  return new;
end $$;
revoke all on function client_leads_private.before_lead_write() from public, anon, authenticated;
revoke all on function client_leads_private.after_lead_write() from public, anon, authenticated;

drop trigger if exists client_leads_before_write on public.client_leads;
create trigger client_leads_before_write before insert or update on public.client_leads
  for each row execute function client_leads_private.before_lead_write();
drop trigger if exists client_leads_after_write on public.client_leads;
create trigger client_leads_after_write after insert or update on public.client_leads
  for each row execute function client_leads_private.after_lead_write();

-- Activiteiten horen altijd bij de website van hun lead.
create or replace function client_leads_private.before_activity_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select l.site_slug into new.site_slug from public.client_leads l where l.id = new.lead_id;
  if new.site_slug is null then raise exception 'Onbekende lead'; end if;
  new.created_at := now();
  if auth.uid() is not null then new.created_by := auth.uid(); end if;
  return new;
end $$;
revoke all on function client_leads_private.before_activity_insert() from public, anon, authenticated;
drop trigger if exists client_lead_activities_before_insert on public.client_lead_activities;
create trigger client_lead_activities_before_insert before insert on public.client_lead_activities
  for each row execute function client_leads_private.before_activity_insert();

alter table public.client_leads enable row level security;
alter table public.client_lead_activities enable row level security;

revoke all on public.client_leads, public.client_lead_activities from public, anon, authenticated;
grant select on public.client_leads to authenticated;
grant insert (site_slug, source, stage, name, email, phone, company_name, city, postal_code, interest, message,
  quote_amount_excl_vat, assigned_to, next_action_at, next_action_note, consent_contact)
  on public.client_leads to authenticated;
grant update (stage, name, email, phone, company_name, city, postal_code, interest, message,
  quote_amount_excl_vat, assigned_to, next_action_at, next_action_note, last_contacted_at, lost_reason)
  on public.client_leads to authenticated;
grant delete on public.client_leads to authenticated;
grant select, insert on public.client_lead_activities to authenticated;
grant all on public.client_leads, public.client_lead_activities to service_role;

drop policy if exists client_leads_read on public.client_leads;
create policy client_leads_read on public.client_leads for select to authenticated
  using ((select public.can_manage_site(site_slug)));
drop policy if exists client_leads_insert on public.client_leads;
create policy client_leads_insert on public.client_leads for insert to authenticated
  with check ((select public.can_manage_site(site_slug)) and source in ('MANUAL','PHONE'));
drop policy if exists client_leads_update on public.client_leads;
create policy client_leads_update on public.client_leads for update to authenticated
  using ((select public.can_manage_site(site_slug)))
  with check ((select public.can_manage_site(site_slug)));
drop policy if exists client_leads_delete on public.client_leads;
create policy client_leads_delete on public.client_leads for delete to authenticated
  using ((select public.is_site_platform_admin()));

drop policy if exists client_lead_activities_read on public.client_lead_activities;
create policy client_lead_activities_read on public.client_lead_activities for select to authenticated
  using ((select public.can_manage_site(site_slug)));
drop policy if exists client_lead_activities_insert on public.client_lead_activities;
create policy client_lead_activities_insert on public.client_lead_activities for insert to authenticated
  with check (activity_type in ('NOTE','CONTACTED') and exists (
    select 1 from public.client_leads l where l.id = lead_id and (select public.can_manage_site(l.site_slug))));

-- Een verantwoordelijke moet actief toegang hebben tot dezelfde website.
create or replace function client_leads_private.check_assignee() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.assigned_to is not null and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to) then
    if not exists (select 1 from public.site_auth_memberships m
                   where m.site_slug = new.site_slug and m.user_id = new.assigned_to and m.active)
       and not exists (select 1 from public.site_auth_platform_admins a
                       where a.user_id = new.assigned_to and a.active) then
      raise exception 'Deze gebruiker heeft geen toegang tot deze website';
    end if;
  end if;
  return new;
end $$;
revoke all on function client_leads_private.check_assignee() from public, anon, authenticated;
drop trigger if exists client_leads_check_assignee on public.client_leads;
create trigger client_leads_check_assignee before insert or update on public.client_leads
  for each row execute function client_leads_private.check_assignee();

-- Gebruikers met toegang tot een website, voor het kiezen van een verantwoordelijke.
create or replace function public.client_lead_site_members(p_site_slug text)
returns table(user_id uuid, email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_manage_site(p_site_slug) then return; end if;
  return query
    select u.id, u.email::text from auth.users u
    join public.site_auth_memberships m on m.user_id = u.id
    where m.site_slug = p_site_slug and m.active
    order by u.email;
end $$;
revoke all on function public.client_lead_site_members(text) from public, anon;
grant execute on function public.client_lead_site_members(text) to authenticated, service_role;

-- Intake: uitsluitend via de edge function (service_role). De sleutel bepaalt de website.
create or replace function public.client_lead_intake(p_key text, p_lead jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  key_row client_leads_private.intake_keys%rowtype;
  window_start timestamptz := date_trunc('hour', now());
  used integer;
  lead_row public.client_leads%rowtype;
  v_source text := upper(coalesce(p_lead->>'source', 'WEBSITE'));
  v_ref text := nullif(left(btrim(coalesce(p_lead->>'source_ref', '')), 200), '');
  v_email text := nullif(lower(btrim(coalesce(p_lead->>'email', ''))), '');
begin
  if p_key is null or length(p_key) < 20 or length(p_key) > 200 or jsonb_typeof(p_lead) <> 'object' then
    return jsonb_build_object('error', 'invalid');
  end if;
  select * into key_row from client_leads_private.intake_keys k
  where k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex') and k.active;
  if not found or not exists (select 1 from public.site_auth_sites s where s.slug = key_row.site_slug and s.active) then
    return jsonb_build_object('error', 'unauthorized');
  end if;

  insert into client_leads_private.intake_limits as l(site_slug, window_started, attempts)
  values (key_row.site_slug, window_start, 1)
  on conflict (site_slug, window_started) do update set attempts = l.attempts + 1
  returning attempts into used;
  if used > 500 then return jsonb_build_object('error', 'limited'); end if;
  delete from client_leads_private.intake_limits where window_started < now() - interval '2 days';

  if v_source not in ('WEBSITE','META','WHATSAPP','GOOGLE','OTHER') then v_source := 'OTHER'; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$') then v_email := null; end if;

  if v_ref is not null then
    select * into lead_row from public.client_leads
    where site_slug = key_row.site_slug and source = v_source and source_ref = v_ref;
    if found then
      return jsonb_build_object('ok', true, 'lead_number', lead_row.lead_number, 'duplicate', true);
    end if;
  end if;

  insert into public.client_leads(site_slug, source, source_ref, campaign, name, email, phone, company_name,
    city, postal_code, interest, message, answers, consent_contact)
  values (key_row.site_slug, v_source, v_ref,
    nullif(left(btrim(coalesce(p_lead->>'campaign', '')), 200), ''),
    nullif(left(btrim(coalesce(p_lead->>'name', '')), 160), ''),
    v_email,
    nullif(left(regexp_replace(coalesce(p_lead->>'phone', ''), '[^0-9+() -]', '', 'g'), 40), ''),
    nullif(left(btrim(coalesce(p_lead->>'company_name', '')), 160), ''),
    nullif(left(btrim(coalesce(p_lead->>'city', '')), 120), ''),
    nullif(left(btrim(coalesce(p_lead->>'postal_code', '')), 12), ''),
    nullif(left(btrim(coalesce(p_lead->>'interest', '')), 200), ''),
    nullif(left(btrim(coalesce(p_lead->>'message', '')), 4000), ''),
    case when jsonb_typeof(p_lead->'answers') = 'object' and pg_column_size(p_lead->'answers') <= 16384
         then p_lead->'answers' else '{}'::jsonb end,
    coalesce((p_lead->>'consent_contact')::boolean, false))
  returning * into lead_row;

  update client_leads_private.intake_keys set last_used_at = now() where id = key_row.id;
  return jsonb_build_object('ok', true, 'lead_number', lead_row.lead_number);
exception
  when check_violation or invalid_text_representation then
    return jsonb_build_object('error', 'invalid');
end $$;
revoke all on function public.client_lead_intake(text, jsonb) from public, anon, authenticated;
grant execute on function public.client_lead_intake(text, jsonb) to service_role;

-- Sleutelbeheer: alleen het Vedantix-platformbeheer. De volledige sleutel wordt eenmalig teruggegeven.
create or replace function public.create_client_lead_intake_key(p_site_slug text, p_label text default 'Website')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare raw text; row_id uuid;
begin
  if not public.is_site_platform_admin() then raise exception 'Geen toegang'; end if;
  if not exists (select 1 from public.site_auth_sites where slug = p_site_slug) then raise exception 'Onbekende website'; end if;
  raw := 'vlk_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into client_leads_private.intake_keys(site_slug, key_hash, key_hint, label, created_by)
  values (p_site_slug, encode(extensions.digest(raw, 'sha256'), 'hex'), right(raw, 6),
          coalesce(nullif(btrim(p_label), ''), 'Website'), auth.uid())
  returning id into row_id;
  return jsonb_build_object('id', row_id, 'key', raw, 'hint', right(raw, 6));
end $$;

create or replace function public.list_client_lead_intake_keys(p_site_slug text default null)
returns table(id uuid, site_slug text, label text, key_hint text, active boolean, created_at timestamptz, last_used_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_site_platform_admin() then raise exception 'Geen toegang'; end if;
  return query select k.id, k.site_slug, k.label, k.key_hint, k.active, k.created_at, k.last_used_at
    from client_leads_private.intake_keys k
    where p_site_slug is null or k.site_slug = p_site_slug
    order by k.created_at desc;
end $$;

create or replace function public.revoke_client_lead_intake_key(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_site_platform_admin() then raise exception 'Geen toegang'; end if;
  update client_leads_private.intake_keys set active = false, revoked_at = coalesce(revoked_at, now()) where id = p_id;
end $$;

revoke all on function public.create_client_lead_intake_key(text, text) from public, anon;
revoke all on function public.list_client_lead_intake_keys(text) from public, anon;
revoke all on function public.revoke_client_lead_intake_key(uuid) from public, anon;
grant execute on function public.create_client_lead_intake_key(text, text) to authenticated;
grant execute on function public.list_client_lead_intake_keys(text) to authenticated;
grant execute on function public.revoke_client_lead_intake_key(uuid) to authenticated;
