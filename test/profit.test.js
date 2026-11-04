const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const { openDb } = require('../lib/db');
const { monthlyReport, dailyReport, consolidate } = require('../lib/profit');

// Reproduit les chiffres du tableur : VENTE 33,99 / ADS 36 / PRODUIT 16,47 / outils 52,20 / frais 2 % / TVA 20 % / IS 15 %
test('récap mensuel identique au tableur', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'S')").run();
  db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,'o1','#1','2026-10-24',33.99,28.33,33.99,0)").run();
  db.prepare("INSERT INTO order_items VALUES (1,'o1','A','A',1,33.99,16.47)").run();
  db.prepare("INSERT INTO ad_spend (shop_id,date,source,cost) VALUES (1,'2026-10-23','google',36)").run();
  const ex = db.prepare('INSERT INTO expenses (shop_id,month,category,label,amount,recurring) VALUES (1,?,?,?,?,?)');
  ex.run('2026-10', 'tools', 'Wetrack', 44.1, 1);
  ex.run('2026-10', 'tools', 'Google Workspace', 8.1, 1);

  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const { months } = monthlyReport(db, shop, '2026-10', '2026-11');
  const oct = months.find((m) => m.month === '2026-10');
  assert.equal(oct.vente, 33.99);
  assert.equal(oct.ads, 36);
  assert.equal(oct.produit, 16.47);
  assert.equal(oct.fixes, 52.2);
  assert.equal(oct.margeBrute, -71.36);
  assert.equal(oct.tvaCollectee, 5.67);
  assert.equal(oct.impot, 0);                 // perte : pas d'IS
  assert.equal(oct.margeNette, -77.02);   // identique au tableur
  assert.equal(oct.pctPub, 105.91);
  assert.equal(oct.pctProduit, 48.46);
  assert.equal(oct.pctFixes, 153.57);
  assert.equal(oct.pctMargeBrute, -209.94);
  // la charge récurrente continue en novembre, sans ventes
  assert.equal(months.find((m) => m.month === '2026-11').fixes, 52.2);
});

test('impôt sur bénéfice et TVA déductible', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name,fee_pct) VALUES (1,'S',0)").run();
  db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,'o1','#1','2026-10-24',1200,1000,1200,0)").run();
  db.prepare("INSERT INTO expenses (shop_id,month,category,label,amount) VALUES (1,'2026-10','vat','TVA ads',50)").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const m = monthlyReport(db, shop, '2026-10', '2026-10').months[0];
  assert.equal(m.tvaCollectee, 200);
  assert.equal(m.tva, 150);
  assert.equal(m.margeBrute, 1200);
  assert.equal(m.impot, 157.5);               // 15 % × (1200 − 150)
  assert.equal(m.margeNette, 892.5);
});

test('suivi quotidien : CPM, CTR, CPC, CPA, P/L, ROI', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'S')").run();
  db.prepare("INSERT INTO ad_spend (shop_id,date,source,cost,clicks,impressions) VALUES (1,'2026-10-23','google',13.41,100,3180)").run();
  db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,'o1','#1','2026-10-23',40.23,33,26.82,0)").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const d = dailyReport(db, shop, '2026-10').days.find((x) => x.date === '2026-10-23');
  assert.equal(d.cpm, 4.22);
  assert.equal(d.ctr, 3.14);
  assert.equal(d.cpc, 0.13);
  assert.equal(d.cpa, 13.41);
  assert.equal(d.pl, 13.41);                  // 26,82 encaissé − 13,41 de pub
  assert.equal(d.rRoi, 3);
  assert.equal(d.cRoi, 2);
});

test('consolidation de plusieurs boutiques', () => {
  const a = { vente: 100, cash: 100, produit: 30, ads: 20, fixes: 10, fees: 2, orders: 2, margeBrute: 38, margeNette: 30, tva: 8, impot: 0 };
  const b = { vente: 300, cash: 250, produit: 90, ads: 80, fixes: 20, fees: 6, orders: 6, margeBrute: 104, margeNette: 80, tva: 24, impot: 0 };
  const t = consolidate([a, b]);
  assert.equal(t.vente, 400);
  assert.equal(t.ads, 100);
  assert.equal(t.margeNette, 110);
  assert.equal(t.pctMargeNette, 27.5);
  assert.equal(t.rRoi, 4);
  assert.equal(t.cRoi, 3.5);
  assert.equal(t.cpa, 12.5);
});

test('boutique vide : totaux à zéro, pas undefined', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'Vide')").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const { total } = monthlyReport(db, shop, '2026-11', '2026-11');
  assert.equal(total.orders, 0);
  assert.equal(total.vente, 0);
  assert.equal(total.margeNette, 0);
});
