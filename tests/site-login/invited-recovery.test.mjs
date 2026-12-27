import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const userId = '40000000-0000-4000-8000-000000000004';
const email = 'invited@example.test';
const site = 'naturehealing';
const origin = 'https://naturehealing.nl';
const baseline = await readFile(new URL('../../supabase/migrations/20260930200413_unified_nature_login.sql', import.meta.url), 'utf8');
const migration = await readFile(new URL('../../supabase/migrations/20261227152004_invited_site_account_recovery.sql', import.meta.url), 'utf8');
const route = async (purpose) => (await db.query('select public.site_login_prepare($1,$2,$3,$4) result', [site,email,origin,purpose])).rows[0].result;
const allowed = async (address=email,id=userId,url=origin) => (await db.query('select public.site_login_recovery_allowed($1,$2,$3,$4) result',[site,address,id,url])).rows[0].result;

before(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,invited_at timestamptz,is_anonymous boolean default false,banned_until timestamptz,deleted_at timestamptz);
    create table public.site_auth_sites(slug text primary key,name text,origin text,active boolean);
    create table public.site_auth_memberships(site_slug text,user_id uuid,active boolean);
    create table public.site_auth_platform_admins(user_id uuid,active boolean);
    insert into public.site_auth_sites values('naturehealing','Nature Healing','https://naturehealing.nl',true);`);
  await db.query('insert into auth.users(id,email,invited_at) values($1,$2,now())',[userId,email]);
  await db.query('insert into public.site_auth_memberships values($1,$2,true)',[site,userId]);
  await db.exec(baseline);
  assert.deepEqual(await route('recovery'), {denied:true}, 'reproduce the original invitation deadlock');
  assert.equal(await allowed(),false);
  await db.exec(migration);
});
beforeEach(async () => {
  await db.exec('truncate site_login_private.limits');
  await db.exec('update auth.users set email_confirmed_at=null,invited_at=now(),is_anonymous=false,banned_until=null,deleted_at=null');
  await db.exec("update public.site_auth_memberships set active=true,site_slug='naturehealing'; update public.site_auth_sites set active=true");
});
after(() => db.close());

test('invited member can recover while direct password login remains blocked',async()=>{
  assert.deepEqual(await route('login'),{denied:true});
  assert.deepEqual(await route('recovery'),{provider:'central',expected_user_id:userId});
  assert.equal(await allowed(),true);
  assert.equal((await db.query('select email_confirmed_at from auth.users')).rows[0].email_confirmed_at,null);
});
test('unconfirmed accounts without an invitation cannot use central recovery',async()=>{
  await db.exec('update auth.users set invited_at=null');
  assert.deepEqual(await route('recovery'),{denied:true});
  assert.equal(await allowed(),false);
});
test('confirmed members keep login and recovery even without invitation metadata',async()=>{
  await db.exec('update auth.users set email_confirmed_at=now(),invited_at=null');
  assert.equal((await route('login')).provider,'central');
  assert.equal((await route('recovery')).provider,'central');
  assert.equal(await allowed(),true);
});
test('recovery rechecks exact email, user, origin, site and active membership',async()=>{
  assert.equal(await allowed('someone-else@example.test'),false);
  assert.equal(await allowed(email,'50000000-0000-4000-8000-000000000005'),false);
  assert.equal(await allowed(email,userId,'https://attacker.test'),false);
  await db.exec('update public.site_auth_memberships set active=false');
  assert.equal(await allowed(),false);
  await db.exec("update public.site_auth_memberships set active=true,site_slug='another-site'");
  assert.equal(await allowed(),false);
  assert.equal((await route('recovery')).provider,'local');
});
test('inactive site, anonymous, banned and deleted accounts stay blocked',async()=>{
  for (const statement of [
    'update public.site_auth_sites set active=false',
    'update auth.users set is_anonymous=true',
    "update auth.users set banned_until=now()+interval '1 day'",
    'update auth.users set deleted_at=now()',
  ]) {
    await db.exec('begin');
    try { await db.exec(statement); assert.deepEqual(await route('recovery'),{denied:true}); assert.equal(await allowed(),false); }
    finally { await db.exec('rollback'); }
  }
});
test('invited member recovery retains its minute and hourly limits',async()=>{
  assert.equal((await route('recovery')).provider,'central');
  assert.deepEqual(await route('recovery'),{limited:true});
  await db.exec("update site_login_private.limits set window_started=now()-interval '61 seconds' where key like 'recovery:gap:%'");
  assert.equal((await route('recovery')).provider,'central');
  await db.exec("update site_login_private.limits set window_started=now()-interval '61 seconds' where key like 'recovery:gap:%'");
  assert.deepEqual(await route('recovery'),{limited:true});
});
test('migration is repeatable and retains service-only access',async()=>{
  await db.exec(migration);
  for(const role of ['anon','authenticated']) {
    await db.exec('set role '+role);
    try { await assert.rejects(route('recovery'),/permission denied/); await assert.rejects(allowed(),/permission denied/); }
    finally { await db.exec('reset role'); }
  }
  await db.exec('set role service_role');
  try { assert.equal((await route('recovery')).provider,'central'); assert.equal(await allowed(),true); }
  finally { await db.exec('reset role'); }
});
