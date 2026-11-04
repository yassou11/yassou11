const { tx } = require('./db');

function rng(seed) { let s = seed; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }

/** Remplit une boutique avec 6 mois de commandes + pub Google fictives. */
function seedDemo(db, shopId) {
  const r = rng(42);
  const products = [
    { sku: 'TSH-001', title: 'T-shirt Oversize', price: 29.9, cost: 9.5 },
    { sku: 'HOO-002', title: 'Hoodie Premium', price: 59.9, cost: 21 },
    { sku: 'CAP-003', title: 'Casquette Brodée', price: 24.9, cost: 6.2 },
    { sku: 'BAG-004', title: 'Tote Bag', price: 19.9, cost: 4.8 },
  ];
  tx(db, () => {
    db.prepare('UPDATE shops SET fee_pct=2, vat_rate=20, tax_rate=15 WHERE id=?').run(shopId);  // exemple uniquement
    const insO = db.prepare('INSERT OR REPLACE INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (?,?,?,?,?,?,?,0)');
    const insI = db.prepare('INSERT INTO order_items (shop_id,order_id,sku,title,qty,unit_price,unit_cost) VALUES (?,?,?,?,?,?,?)');
    const insA = db.prepare(`INSERT OR REPLACE INTO ad_spend (shop_id,date,source,cost,clicks,impressions,conv_value) VALUES (?,?,'google',?,?,?,?)`);
    let n = 1000;
    for (let d = 180; d >= 0; d--) {
      const date = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
      const spend = 40 + r() * 60;
      insA.run(shopId, date, spend, Math.round(spend * 0.9), Math.round(spend * 28), spend * (1.8 + r() * 1.4));
      const count = Math.round(spend / 14 + r() * 3);
      for (let k = 0; k < count; k++) {
        const id = `demo-${n++}`;
        const lines = [];
        const nl = 1 + Math.floor(r() * 2);
        for (let l = 0; l < nl; l++) lines.push({ p: products[Math.floor(r() * products.length)], q: 1 + Math.floor(r() * 2) });
        const subtotal = lines.reduce((s, x) => s + x.p.price * x.q, 0);
        const gross = subtotal + 4.9;
        insO.run(shopId, id, '#' + n, date, gross, gross / 1.2, r() < 0.9 ? gross : 0);  // ~10 % non encaissé (paiement en attente)
        for (const x of lines) insI.run(shopId, id, x.p.sku, x.p.title, x.q, x.p.price, x.p.cost);
      }
    }
    const ins = db.prepare('INSERT INTO expenses (shop_id,month,category,label,amount,recurring) VALUES (?,?,?,?,?,?)');
    const month = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 7);
    ins.run(shopId, new Date().toISOString().slice(0, 7), 'ads', 'Meta Ads', 850, 0);
    // Charges fixes récurrentes (à partir du premier mois de données)
    for (const [cat, label, amt] of [['tools', 'Shopify', 39], ['tools', 'Klaviyo', 20], ['tools', 'Wetrack', 44.1], ['tools', 'Google Workspace', 8.1],
      ['apps', 'Crush image', 9], ['apps', 'Simprosys', 25], ['apps', 'GDPR', 5]]) ins.run(shopId, month, cat, label, amt, 1);
  });
}

module.exports = { seedDemo };
