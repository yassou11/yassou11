const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const { openDb } = require('../lib/db');
const { monthlyReport } = require('../lib/profit');

test('calcule le profit mensuel', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO users (email,pw_hash) VALUES ('a@b.c','x')").run();
  db.prepare("INSERT INTO shops (user_id,name,fee_pct,fee_fixed,shipping_cost,default_cogs_pct) VALUES (1,'S',3,0.5,4,50)").run();
  const o = db.prepare("INSERT INTO orders VALUES (1,?,?,?,?,?,?)");
  o.run('o1', '#1', '2026-10-05', 120, 100, 0);
  o.run('o2', '#2', '2026-10-06', 60, 50, 0);
  o.run('o3', '#3', '2026-10-07', 999, 999, 1); // annulée : ignorée
  const i = db.prepare("INSERT INTO order_items VALUES (1,?,?,?,?,?,?)");
  i.run('o1', 'A', 'A', 2, 50, 10);      // coût Shopify 10 → 20
  i.run('o2', 'B', 'B', 1, 50, null);    // pas de coût → 50% de 50 = 25
  db.prepare("INSERT INTO ad_spend VALUES (1,'2026-10-05','google',30,0,0,0)").run();
  db.prepare("INSERT INTO expenses (shop_id,month,category,label,amount) VALUES (1,'2026-10','ads','Meta',20)").run();
  db.prepare("INSERT INTO expenses (shop_id,month,category,label,amount) VALUES (1,'2026-10','other','Apps',10)").run();
  db.prepare("INSERT INTO product_costs VALUES (1,'B',15)").run();       // surcharge → 15

  const shop = db.prepare('SELECT * FROM shops WHERE id=1').get();
  const { months } = monthlyReport(db, shop, '2026-10', '2026-10');
  const m = months[0];
  assert.equal(m.orders, 2);
  assert.equal(m.revenue, 150);
  assert.equal(m.cogs, 35);                   // 20 + 15
  assert.equal(m.fees, 6.4);                  // 180*3% + 2*0.5
  assert.equal(m.shipping, 8);
  assert.equal(m.ads, 50);                    // 30 Google + 20 manuel
  assert.equal(m.other, 10);
  assert.equal(m.profit, 40.6);
  assert.equal(m.roas, 3);
});
