const { tx } = require('./db');
const { decrypt } = require('./crypto');
const shopify = require('./shopify');
const gads = require('./googleads');

const isoDaysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

/**
 * Synchronise une boutique.
 *  - complet (défaut) : toutes les commandes des `days` derniers jours + dépenses Google Ads.
 *  - rapide (opts.quick) : Shopify = seulement les commandes modifiées depuis la dernière synchro (très léger,
 *    adapté à un appel chaque minute) ; Google Ads = hier + aujourd'hui, et seulement si opts.google.
 */
async function syncShop(db, shop, days = 90, opts = {}) {
  const errors = [];
  const startedAt = new Date().toISOString();
  const since = isoDaysAgo(days), today = isoDaysAgo(0);

  if (shop.shopify_domain && (shop.shopify_token || (shop.shopify_client_id && shop.shopify_client_secret))) {
    try {
      const token = shop.shopify_client_id && shop.shopify_client_secret
        ? await shopify.getAccessToken(shop.shopify_domain, shop.shopify_client_id, decrypt(shop.shopify_client_secret))
        : decrypt(shop.shopify_token);
      // marge de 10 min pour ne rien rater entre deux passages
      const updatedSince = opts.quick && shop.last_shopify_sync_at
        ? new Date(Date.parse(shop.last_shopify_sync_at) - 10 * 60e3).toISOString() : null;
      const { orders, currency } = await shopify.fetchOrders(shop.shopify_domain, token, since, { updatedSince });
      tx(db, () => {
        const up = db.prepare('INSERT OR REPLACE INTO orders (shop_id,order_id,name,date,gross,revenue,cash,cancelled) VALUES (?,?,?,?,?,?,?,?)');
        const del = db.prepare('DELETE FROM order_items WHERE shop_id=? AND order_id=?');
        const ins = db.prepare('INSERT INTO order_items (shop_id,order_id,sku,title,qty,unit_price,unit_cost) VALUES (?,?,?,?,?,?,?)');
        for (const o of orders) {
          up.run(shop.id, o.id, o.name, o.date, o.gross, o.revenue, o.cash, o.cancelled);
          del.run(shop.id, o.id);
          for (const i of o.items) ins.run(shop.id, o.id, i.sku, i.title, i.qty, i.unitPrice, i.unitCost);
        }
        if (currency) db.prepare('UPDATE shops SET currency=? WHERE id=?').run(currency, shop.id);
        db.prepare('UPDATE shops SET last_shopify_sync_at=? WHERE id=?').run(startedAt, shop.id);
      });
    } catch (e) { errors.push(e.message); }
  }

  if (shop.gads_customer_id && shop.gads_refresh_token && gads.configured() && (!opts.quick || opts.google)) {
    try {
      const rows = await gads.fetchDailySpend(decrypt(shop.gads_refresh_token), shop.gads_customer_id, shop.gads_login_customer_id,
        opts.quick ? isoDaysAgo(1) : since, today);
      tx(db, () => {
        const up = db.prepare(`INSERT OR REPLACE INTO ad_spend (shop_id,date,source,cost,clicks,impressions,conv_value) VALUES (?,?,'google',?,?,?,?)`);
        for (const r of rows) up.run(shop.id, r.date, r.cost, r.clicks, r.impressions, r.convValue);
        db.prepare('UPDATE shops SET gads_imported=1 WHERE id=?').run(shop.id);
      });
    } catch (e) { errors.push(e.message); }
  }

  db.prepare('UPDATE shops SET last_sync_at=?, last_sync_error=? WHERE id=?')
    .run(new Date().toISOString(), errors.join(' | ') || null, shop.id);
  return errors;
}

module.exports = { syncShop };
