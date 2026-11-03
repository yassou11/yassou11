const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Rapport mensuel de rentabilité pour une boutique.
 * Profit = CA HT - COGS - frais de paiement - livraison - pub - autres charges
 */
function monthlyReport(db, shop, fromMonth, toMonth) {
  const months = new Map();
  const get = (m) => {
    if (!months.has(m)) months.set(m, {
      month: m, orders: 0, gross: 0, revenue: 0, cogs: 0, fees: 0, shipping: 0,
      adsGoogle: 0, adsManual: 0, other: 0, clicks: 0, impressions: 0,
    });
    return months.get(m);
  };

  const orderRows = db.prepare(`
    SELECT substr(date,1,7) m, COUNT(*) n, SUM(gross) gross, SUM(revenue) revenue
    FROM orders WHERE shop_id=? AND cancelled=0 AND substr(date,1,7) BETWEEN ? AND ?
    GROUP BY m`).all(shop.id, fromMonth, toMonth);
  for (const r of orderRows) {
    const o = get(r.m);
    o.orders = r.n; o.gross = r.gross; o.revenue = r.revenue;
    o.fees = r.gross * shop.fee_pct / 100 + r.n * shop.fee_fixed;
    o.shipping = r.n * shop.shipping_cost;
  }

  // Coût produit : surcharge manuelle (SKU) > coût Shopify > % de COGS par défaut
  const cogsRows = db.prepare(`
    SELECT substr(o.date,1,7) m, SUM(i.qty * COALESCE(pc.cost,
        CASE WHEN i.unit_cost > 0 THEN i.unit_cost END,
        i.unit_price * ? / 100.0)) cogs
    FROM order_items i
    JOIN orders o ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    LEFT JOIN product_costs pc ON pc.shop_id=i.shop_id AND pc.sku=i.sku AND i.sku != ''
    WHERE i.shop_id=? AND o.cancelled=0 AND substr(o.date,1,7) BETWEEN ? AND ?
    GROUP BY m`).all(shop.default_cogs_pct, shop.id, fromMonth, toMonth);
  for (const r of cogsRows) get(r.m).cogs = r.cogs;

  const adRows = db.prepare(`
    SELECT substr(date,1,7) m, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp
    FROM ad_spend WHERE shop_id=? AND substr(date,1,7) BETWEEN ? AND ? GROUP BY m`)
    .all(shop.id, fromMonth, toMonth);
  for (const r of adRows) { const o = get(r.m); o.adsGoogle = r.cost; o.clicks = r.clicks; o.impressions = r.imp; }

  const expRows = db.prepare(`
    SELECT month m, category, SUM(amount) amt FROM expenses
    WHERE shop_id=? AND month BETWEEN ? AND ? GROUP BY m, category`).all(shop.id, fromMonth, toMonth);
  for (const r of expRows) { const o = get(r.m); if (r.category === 'ads') o.adsManual = r.amt; else o.other = r.amt; }

  const rows = [...months.values()].sort((a, b) => (a.month < b.month ? 1 : -1)).map(finalize);
  const total = finalize(rows.reduce((t, r) => {
    for (const k of ['orders','gross','revenue','cogs','fees','shipping','adsGoogle','adsManual','other','clicks','impressions']) t[k] = (t[k] || 0) + r[k];
    return t;
  }, { month: 'Total' }));
  return { months: rows, total };
}

function finalize(o) {
  const ads = o.adsGoogle + o.adsManual;
  const contribution = o.revenue - o.cogs - o.fees - o.shipping;   // marge avant pub
  const profit = contribution - ads - o.other;
  return {
    ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])),
    ads: round(ads),
    contribution: round(contribution),
    profit: round(profit),
    margin: o.revenue > 0 ? round(profit / o.revenue * 100) : null,
    aov: o.orders > 0 ? round(o.gross / o.orders) : null,
    roas: ads > 0 ? round(o.revenue / ads) : null,
    // ROAS minimum pour ne pas perdre d'argent sur la pub
    breakEvenRoas: contribution > 0 ? round(o.revenue / contribution) : null,
    cpa: o.orders > 0 && ads > 0 ? round(ads / o.orders) : null,
  };
}

module.exports = { monthlyReport };
