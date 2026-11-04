const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const { openDb } = require('../lib/db');
const { encrypt } = require('../lib/crypto');
const shopify = require('../lib/shopify');
const { syncShop } = require('../lib/sync');

function setup() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare(`INSERT INTO shops (user_id,name,shopify_domain,shopify_client_id,shopify_client_secret)
    VALUES (1,'S','s.myshopify.com','cid',?)`).run(encrypt('secret'));
  return db;
}
const order = (id, gross, cancelled = 0) => ({ id, name: '#' + id, date: '2026-11-04', gross, revenue: gross, cash: gross, cancelled, items: [{ sku: 'A', title: 'A', qty: 1, unitPrice: gross, unitCost: 5 }] });

test('synchro complète puis rapide : seules les commandes modifiées sont redemandées', async () => {
  const db = setup();
  const calls = [];
  shopify.getAccessToken = async () => 'tok';
  shopify.fetchOrders = async (domain, token, since, opts) => {
    calls.push(opts);
    return calls.length === 1 ? { orders: [order('1', 50), order('2', 80)], currency: 'EUR' }
      : { orders: [order('2', 80, 1), order('3', 20)], currency: 'EUR' };    // la commande 2 est annulée, la 3 est nouvelle
  };

  let shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  assert.deepEqual(await syncShop(db, shop, 45), []);
  assert.equal(calls[0].updatedSince, null);                                  // complète
  shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  assert.ok(shop.last_shopify_sync_at);

  assert.deepEqual(await syncShop(db, shop, 45, { quick: true }), []);
  assert.ok(calls[1].updatedSince);                                           // rapide : filtre sur la date de modification
  assert.ok(Date.parse(calls[1].updatedSince) < Date.parse(shop.last_shopify_sync_at));   // avec 10 min de marge

  const rows = db.prepare('SELECT order_id, cancelled FROM orders ORDER BY order_id').all();
  assert.deepEqual(rows.map((r) => [r.order_id, r.cancelled]), [['1', 0], ['2', 1], ['3', 0]]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM order_items').get().n, 3);   // pas de doublons de lignes
});

test('première synchro rapide sans historique : repli sur une synchro complète', async () => {
  const db = setup();
  let seen;
  shopify.getAccessToken = async () => 'tok';
  shopify.fetchOrders = async (d, t, since, opts) => { seen = opts; return { orders: [], currency: 'EUR' }; };
  await syncShop(db, db.prepare('SELECT * FROM shops WHERE id=1').get(), 45, { quick: true });
  assert.equal(seen.updatedSince, null);
});
