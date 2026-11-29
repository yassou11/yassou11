const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const { openDb } = require('../lib/db');
const { monthlyReport, dailyReport, consolidate, compare } = require('../lib/profit');

// Reproduit les chiffres du tableur : VENTE 33,99 / ADS 36 / PRODUIT 16,47 / outils 52,20 / frais 2 % / TVA 20 % / IS 15 %
test('récap mensuel identique au tableur', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name,fee_pct,vat_rate,tax_rate) VALUES (1,'S',2,20,15)").run();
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
  db.prepare("INSERT INTO shops (user_id,name,fee_pct,vat_rate,tax_rate) VALUES (1,'S',0,20,15)").run();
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
  const d = dailyReport(db, shop, '2026-10-01', '2026-10-31').days.find((x) => x.date === '2026-10-23');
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

test('aucune valeur imposée : sans taux, TVA / impôt / frais valent 0', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'S')").run();
  db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,'o1','#1','2026-10-24',100,100,100,0)").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const m = compare(db, shop, '2026-10-01', '2026-10-31').current;
  assert.equal(m.fees, 0); assert.equal(m.tva, 0); assert.equal(m.impot, 0);
  assert.equal(m.margeNette, 100);
});

test('période libre : charges proratisées et comparaison avec la période précédente', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'S')").run();
  db.prepare("INSERT INTO expenses (shop_id,month,category,label,amount,recurring) VALUES (1,'2026-10','tools','Outil',31,1)").run();
  const o = db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,?,?,?,?,?,?,0)");
  o.run('a', '#1', '2026-10-20', 50, 50, 50);
  o.run('b', '#2', '2026-10-25', 80, 80, 80);
  o.run('c', '#3', '2026-10-28', 100, 100, 100);
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const c = compare(db, shop, '2026-10-24', '2026-10-30');   // 7 jours
  assert.equal(c.days, 7);
  assert.equal(c.current.vente, 180);
  assert.equal(c.current.fixes, 7);                            // 31 € × 7/31
  assert.equal(c.prevFrom, '2026-10-17'); assert.equal(c.prevTo, '2026-10-23');
  assert.equal(c.previous.vente, 50);
});

test('charges en pourcentage : URSSAF sur l\'encaissé, import sur le coût produit', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'S')").run();
  db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,'o1','#1','2026-10-10',1000,1000,800,0)").run();
  db.prepare("INSERT INTO order_items VALUES (1,'o1','A','A',1,1000,400)").run();                       // coût produit 400
  const ex = db.prepare('INSERT INTO expenses (shop_id,month,category,label,amount,recurring,unit,base) VALUES (1,?,?,?,?,?,?,?)');
  ex.run('2026-10', 'social', 'URSSAF', 12, 1, 'pct', 'cash');                                          // 12 % de 800 = 96
  ex.run('2026-10', 'import', 'Douane', 5, 1, 'pct', 'produit');                                        // 5 % de 400 = 20
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();

  const oct = compare(db, shop, '2026-10-01', '2026-10-31').current;
  assert.equal(oct.social, 96);
  assert.equal(oct.importFees, 20);
  assert.equal(oct.margeBrute, 1000 - 400 - 20);                 // l'import réduit la marge brute
  assert.equal(oct.margeNette, 580 - 96);                        // l'URSSAF est retirée après

  // le pourcentage suit les ventes réelles de la sous-période (aucune vente le 1er → 0)
  assert.equal(compare(db, shop, '2026-10-01', '2026-10-09').current.social, 0);
  assert.equal(compare(db, shop, '2026-10-10', '2026-10-10').current.social, 96);
  // un mois sans vente ne coûte rien en pourcentage
  assert.equal(compare(db, shop, '2026-11-01', '2026-11-30').current.social, 0);
});

test('paliers de coût par quantité (projecteur : 1 = 8,60 · 2 = 12,80 · 3 = 16,90)', () => {
  const { tierCost } = require('../lib/profit');
  const t = [{ qty: 1, cost: 8.6 }, { qty: 2, cost: 12.8 }, { qty: 3, cost: 16.9 }];
  assert.equal(tierCost(t, 1), 8.6);
  assert.equal(tierCost(t, 2), 12.8);                    // pas 2 × 8,60
  assert.equal(tierCost(t, 3), 16.9);
  assert.equal(Math.round(tierCost(t, 4) * 100) / 100, 22.53);   // au-delà : coût moyen du palier 3 (16,90 / 3) × 4
  assert.equal(tierCost([{ qty: 2, cost: 12.8 }], 1), 6.4);      // sous le plus petit palier : coût moyen de ce palier
});

test('coût produit : manuel (SKU) > paliers > Shopify > 33,33 % par défaut', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name,default_cogs_pct) VALUES (1,'S',33.33)").run();
  const o = db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,?,?, '2026-11-02',100,100,100,0)");
  const it = db.prepare('INSERT INTO order_items VALUES (1,?,?,?,?,?,?)');
  o.run('a', '#1'); it.run('a', 'P-1', 'Projecteur', 2, 29.9, 4);           // 2 projecteurs : palier 12,80 (Shopify dirait 8)
  o.run('b', '#2'); it.run('b', 'S-1', 'Lampe', 1, 30, null);               // sans coût : 33,33 % de 30
  o.run('c', '#3'); it.run('c', 'M-1', 'Veilleuse', 1, 20, 5);              // coût Shopify 5
  o.run('d', '#4'); it.run('d', 'M-2', 'Manuel', 3, 20, 5);                 // coût manuel 2 × 3
  db.prepare("INSERT INTO product_costs VALUES (1,'M-2',2)").run();
  const tr = db.prepare('INSERT INTO product_tiers VALUES (1,?,?,?)');
  tr.run('Projecteur', 1, 8.6); tr.run('Projecteur', 2, 12.8); tr.run('Projecteur', 3, 16.9);
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const { current } = compare(db, shop, '2026-11-01', '2026-11-30');
  assert.equal(current.produit, Math.round((12.8 + 30 * 0.3333 + 5 + 6) * 100) / 100);
});

test('récap par semaine : semaines du lundi au dimanche, semaine en cours partielle, total cohérent', () => {
  const { weeklyReport } = require('../lib/profit');
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name) VALUES (1,'S')").run();
  const o = db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,?,?,?,?,?,?,0)");
  o.run('a', '#1', '2026-10-26', 100, 100, 100);    // lundi  -> semaine du 26 oct.
  o.run('b', '#2', '2026-11-01', 50, 50, 50);       // dimanche -> même semaine
  o.run('c', '#3', '2026-11-02', 30, 30, 30);       // lundi suivant -> semaine en cours
  db.prepare("INSERT INTO ad_spend (shop_id,date,source,cost) VALUES (1,'2026-10-30','google',40)").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();

  const r = weeklyReport(db, shop, 3, '2026-11-04');                // un mercredi
  assert.deepEqual(r.weeks.map((w) => [w.from, w.to]), [['2026-11-02', '2026-11-08'], ['2026-10-26', '2026-11-01'], ['2026-10-19', '2026-10-25']]);
  assert.equal(r.weeks[0].partial, true); assert.equal(r.weeks[0].until, '2026-11-04');
  assert.equal(r.weeks[1].partial, false);
  assert.equal(r.weeks[0].vente, 30);
  assert.equal(r.weeks[1].vente, 150); assert.equal(r.weeks[1].orders, 2); assert.equal(r.weeks[1].ads, 40);
  assert.equal(r.weeks[2].vente, 0);
  assert.equal(r.total.vente, 180); assert.equal(r.total.ads, 40);
});

test('coûts fournisseur saisis en dollars : convertis en euros (paliers et coût manuel), pas le coût Shopify', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name,cost_usd_per_eur) VALUES (1,'S',1.15)").run();       // 1 € = 1,15 $
  const o = db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,?,?,'2026-11-10',50,50,50,0)");
  const it = db.prepare('INSERT INTO order_items VALUES (1,?,?,?,?,?,?)');
  o.run('a', '#1'); it.run('a', 'P-1', 'Projecteur', 2, 30, null);          // palier 2 pièces : 12,80 $
  o.run('b', '#2'); it.run('b', 'M-1', 'Manuel', 1, 20, null);              // coût manuel 5,75 $
  o.run('c', '#3'); it.run('c', 'S-1', 'Shopify', 1, 20, 4);                // coût Shopify 4 (déjà en €)
  db.prepare("INSERT INTO product_tiers VALUES (1,'Projecteur',1,8.6)").run();
  db.prepare("INSERT INTO product_tiers VALUES (1,'Projecteur',2,12.8)").run();
  db.prepare("INSERT INTO product_costs VALUES (1,'M-1',5.75)").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const { current } = compare(db, shop, '2026-11-01', '2026-11-30');
  assert.equal(current.produit, Math.round((12.8 / 1.15 + 5.75 / 1.15 + 4) * 100) / 100);        // 11,13 + 5,00 + 4,00
  // sans taux (0) : les coûts saisis sont pris tels quels
  db.prepare('UPDATE shops SET cost_usd_per_eur=0 WHERE id=1').run();
  const shop2 = db.prepare('SELECT * FROM shops WHERE id=1').get();
  assert.equal(compare(db, shop2, '2026-11-01', '2026-11-30').current.produit, Math.round((12.8 + 5.75 + 4) * 100) / 100);
});

test('ROI seuil : tient compte de l\'URSSAF (1 / part de la vente qui reste avant la pub)', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name,fee_pct) VALUES (1,'S',0)").run();
  db.prepare("INSERT INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (1,'o','#1','2026-11-10',1000,1000,1000,0)").run();
  db.prepare("INSERT INTO order_items VALUES (1,'o','A','A',1,1000,300)").run();                          // produit 300
  db.prepare("INSERT INTO expenses (shop_id,month,category,label,amount,recurring,unit,base) VALUES (1,'2026-11','social','URSSAF',20,0,'pct','vente')").run();  // 200
  db.prepare("INSERT INTO ad_spend (shop_id,date,source,cost) VALUES (1,'2026-11-10','google',100)").run();
  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const c = compare(db, shop, '2026-11-01', '2026-11-30').current;
  assert.equal(c.breakEvenRoi, 2);          // 1000 / (1000 − 300 − 200) = 2
  assert.equal(c.rRoi, 10);
});
