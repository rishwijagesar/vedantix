import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientLeadIntakeHandler } from '../../supabase/functions/_shared/client-lead-intake-handler.ts';

const post = (body: unknown, key = 'vlk_' + 'a'.repeat(48)) =>
  new Request('https://x.test', { method: 'POST', headers: { 'x-vedantix-lead-key': key, 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('forwards cleaned fields only; site is never taken from the body', async () => {
  let seen: any;
  const handler = createClientLeadIntakeHandler(async (_key, lead) => { seen = lead; return { ok: true, lead_number: 'L-ABC1234' }; });
  const res = await handler(post({ name: ' Rishwi\u0007 ', email: 'r@x.nl', site_slug: 'other', stage: 'WON', consent_contact: 'yes' }));
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true, lead_number: 'L-ABC1234' });
  assert.deepEqual(seen, { name: 'Rishwi', email: 'r@x.nl', consent_contact: false });
});

test('rejects missing key, bad json, empty contact and maps rpc errors', async () => {
  const handler = createClientLeadIntakeHandler(async (_k, lead) => ({ error: lead.name === 'limit' ? 'limited' : 'unauthorized' }));
  assert.equal((await handler(post({ name: 'x' }, ''))).status, 401);
  assert.equal((await handler(post('{nope'))).status, 400);
  assert.equal((await handler(post({ message: 'alleen tekst' }))).status, 400);
  assert.equal((await handler(post({ name: 'x' }))).status, 401);
  assert.equal((await handler(post({ name: 'limit' }))).status, 429);
  assert.equal((await handler(new Request('https://x.test', { method: 'GET' }))).status, 405);
});

test('honeypot pretends success without storing', async () => {
  let called = false;
  const handler = createClientLeadIntakeHandler(async () => { called = true; return { ok: true }; });
  assert.equal((await handler(post({ name: 'bot', website: 'http://spam' }))).status, 200);
  assert.equal(called, false);
});
