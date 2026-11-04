const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const http = require('node:http');
const { openDb } = require('../lib/db');
const { createApp } = require('../server');

async function boot() {
  const app = createApp(openDb(':memory:'));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  const call = async (method, path, body, json = true) => {
    const res = await fetch(base + '/api' + path, { method, headers: { ...(json ? { 'Content-Type': 'application/json' } : {}), cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { call, close: () => server.close() };
}

test('supprimer une charge : DELETE en JSON passe, sans JSON il est refusé (CSRF)', async () => {
  const { call, close } = await boot();
  await call('POST', '/signup', { email: 'a@b.co', password: 'password1' });
  const shop = (await call('POST', '/shops', { name: 'S' })).body.id;
  const add = await call('POST', `/shops/${shop}/expenses`, { month: '2026-11', category: 'social', label: 'URSSAF', amount: 12, recurring: true, unit: 'pct', base: 'cash' });
  assert.equal(add.status, 200);
  const list = (await call('GET', `/shops/${shop}/expenses`)).body;
  assert.equal(list[0].unit, 'pct'); assert.equal(list[0].base, 'cash'); assert.equal(list[0].amount, 12);

  assert.equal((await call('DELETE', `/shops/${shop}/expenses/${list[0].id}`, undefined, false)).status, 415);   // sans Content-Type JSON
  assert.equal((await call('DELETE', `/shops/${shop}/expenses/${list[0].id}`, {})).status, 200);                  // comme le fait désormais l'interface
  assert.equal((await call('GET', `/shops/${shop}/expenses`)).body.length, 0);
  close();
});

test('un taux > 100 % ou un pourcentage sur la TVA est refusé', async () => {
  const { call, close } = await boot();
  await call('POST', '/signup', { email: 'a@b.co', password: 'password1' });
  const shop = (await call('POST', '/shops', { name: 'S' })).body.id;
  assert.equal((await call('POST', `/shops/${shop}/expenses`, { month: '2026-11', category: 'social', label: 'X', amount: 150, unit: 'pct' })).status, 400);
  assert.equal((await call('POST', `/shops/${shop}/expenses`, { month: '2026-11', category: 'vat', label: 'X', amount: 5, unit: 'pct' })).status, 400);
  close();
});
