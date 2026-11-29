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

test('import CSV Google Ads : jours importés, remplacés à la réimportation, comptés dans la vue d\'ensemble', async () => {
  const { call, close } = await boot();
  await call('POST', '/signup', { email: 'a@b.co', password: 'password1' });
  const shop = (await call('POST', '/shops', { name: 'S' })).body.id;
  const csv = 'Rapport\nJour;Coût;Impr.;Clics\n2026-10-23;13,41;3 180;100\n2026-10-24;20,00;4 000;120\nTotal;33,41;7 180;220';
  const r1 = await call('POST', `/shops/${shop}/google/import-csv`, { csv });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.days, 2); assert.equal(r1.body.cost, 33.41); assert.equal(r1.body.skipped, 1);

  const rep = (await call('GET', `/shops/${shop}/report?from=2026-10-01&to=2026-10-31`)).body.current;
  assert.equal(rep.adsGoogle, 33.41); assert.equal(rep.clicks, 220); assert.equal(rep.impressions, 7180);

  // réimport avec un chiffre corrigé : remplacé, pas doublé
  await call('POST', `/shops/${shop}/google/import-csv`, { csv: 'Jour;Coût;Impr.;Clics\n2026-10-23;10,00;3 000;90' });
  const rep2 = (await call('GET', `/shops/${shop}/report?from=2026-10-01&to=2026-10-31`)).body.current;
  assert.equal(rep2.adsGoogle, 30);                       // 10 (corrigé) + 20 (inchangé)

  assert.equal((await call('POST', `/shops/${shop}/google/import-csv`, { csv: 'n importe quoi' })).status, 400);
  assert.equal((await call('POST', `/shops/${shop}/google/import-csv`, {})).status, 400);
  close();
});

test('paliers de coût : enregistrement, lecture, remplacement, suppression, validation', async () => {
  const { call, close } = await boot();
  await call('POST', '/signup', { email: 'a@b.co', password: 'password1' });
  const shop = (await call('POST', '/shops', { name: 'S' })).body.id;
  const put = (body) => call('PUT', `/shops/${shop}/tiers`, body);
  assert.equal((await put({ title: 'Projecteur', tiers: [{ qty: 1, cost: 8.6 }, { qty: 2, cost: 12.8 }, { qty: 3, cost: 16.9 }] })).status, 200);
  let r = (await call('GET', `/shops/${shop}/tiers`)).body;
  assert.equal(r.products[0].title, 'Projecteur'); assert.deepEqual(r.products[0].tiers.map((t) => t.cost), [8.6, 12.8, 16.9]);
  await put({ title: 'Projecteur', tiers: [{ qty: 1, cost: 9 }] });                 // remplace tout
  assert.equal((await call('GET', `/shops/${shop}/tiers`)).body.products[0].tiers.length, 1);
  assert.equal((await put({ title: 'Projecteur', tiers: [{ qty: 0, cost: 1 }] })).status, 400);   // quantité invalide
  assert.equal((await put({ title: 'Projecteur', tiers: [{ qty: 1, cost: -2 }] })).status, 400);  // coût négatif
  assert.equal((await put({ title: '', tiers: [{ qty: 1, cost: 1 }] })).status, 400);
  assert.equal((await put({ title: 'Projecteur', tiers: [] })).status, 200);                      // suppression
  assert.equal((await call('GET', `/shops/${shop}/tiers`)).body.products.length, 0);
  close();
});

test('récap par semaine : route /weekly, nombre de semaines borné', async () => {
  const { call, close } = await boot();
  await call('POST', '/signup', { email: 'a@b.co', password: 'password1' });
  const shop = (await call('POST', '/shops', { name: 'S' })).body.id;
  const r = (await call('GET', `/shops/${shop}/weekly?weeks=5`)).body;
  assert.equal(r.weeks.length, 5); assert.equal(r.weeks[0].partial === true || r.weeks[0].partial === false, true);
  assert.equal((await call('GET', `/shops/${shop}/weekly?weeks=999`)).body.weeks.length, 52);
  assert.equal((await call('GET', `/shops/${shop}/weekly`)).body.weeks.length, 12);
  close();
});

test('taux de change des coûts : enregistré, renvoyé, refusé s\'il est absurde', async () => {
  const { call, close } = await boot();
  await call('POST', '/signup', { email: 'a@b.co', password: 'password1' });
  const shop = (await call('POST', '/shops', { name: 'S' })).body.id;
  assert.equal((await call('PATCH', `/shops/${shop}`, { costUsdPerEur: 1.15 })).body.costUsdPerEur, 1.15);
  assert.equal((await call('PATCH', `/shops/${shop}`, { costUsdPerEur: 0 })).body.costUsdPerEur, 0);   // retour aux coûts en €
  assert.equal((await call('PATCH', `/shops/${shop}`, { costUsdPerEur: 50 })).status, 400);
  assert.equal((await call('PATCH', `/shops/${shop}`, { costUsdPerEur: -1 })).status, 400);
  close();
});
