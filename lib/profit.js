const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const div = (a, b) => (b > 0 ? round(a / b) : null);

function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/**
 * Récap mensuel (même logique que le tableur) :
 *   Marge brute = VENTE − ADS − PRODUIT − charges fixes − frais de paiement
 *   TVA         = TVA collectée (VENTE × t/(1+t)) − TVA déductible saisie
 *   Impôt       = IS × max(0, marge brute − TVA)
 *   Marge nette = marge brute − TVA − impôt
 * VENTE est TTC (total payé par les clients, remboursements déduits, annulées exclues).
 */
function monthlyReport(db, shop, fromMonth, toMonth) {
  const acc = new Map(monthsBetween(fromMonth, toMonth).map((m) => [m, {
    month: m, orders: 0, vente: 0, cash: 0, produit: 0, adsGoogle: 0, adsManual: 0,
    outils: 0, apps: 0, autres: 0, tvaDeductible: 0, clicks: 0, impressions: 0,
  }]));

  for (const r of db.prepare(`
    SELECT substr(date,1,7) m, COUNT(*) n, SUM(gross) vente, SUM(cash) cash
    FROM orders WHERE shop_id=? AND cancelled=0 AND substr(date,1,7) BETWEEN ? AND ? GROUP BY m`).all(shop.id, fromMonth, toMonth)) {
    Object.assign(acc.get(r.m), { orders: r.n, vente: r.vente, cash: r.cash, produit: r.n * shop.shipping_cost });
  }

  // Coût produit : surcharge manuelle (SKU) > coût Shopify > % par défaut du prix
  for (const r of db.prepare(`
    SELECT substr(o.date,1,7) m, SUM(i.qty * COALESCE(pc.cost,
        CASE WHEN i.unit_cost > 0 THEN i.unit_cost END, i.unit_price * ? / 100.0)) cogs
    FROM order_items i JOIN orders o ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    LEFT JOIN product_costs pc ON pc.shop_id=i.shop_id AND pc.sku=i.sku AND i.sku != ''
    WHERE i.shop_id=? AND o.cancelled=0 AND substr(o.date,1,7) BETWEEN ? AND ? GROUP BY m`)
    .all(shop.default_cogs_pct, shop.id, fromMonth, toMonth)) acc.get(r.m).produit += r.cogs;

  for (const r of db.prepare(`
    SELECT substr(date,1,7) m, source, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp
    FROM ad_spend WHERE shop_id=? AND substr(date,1,7) BETWEEN ? AND ? GROUP BY m, source`).all(shop.id, fromMonth, toMonth)) {
    const o = acc.get(r.m);
    o[r.source === 'google' ? 'adsGoogle' : 'adsManual'] += r.cost;
    o.clicks += r.clicks; o.impressions += r.imp;
  }

  // Charges saisies à la main ; les récurrentes s'appliquent à chaque mois depuis leur mois de départ
  const exps = db.prepare('SELECT month, category, amount, recurring FROM expenses WHERE shop_id=? AND month<=?').all(shop.id, toMonth);
  const field = { ads: 'adsManual', tools: 'outils', apps: 'apps', other: 'autres', vat: 'tvaDeductible' };
  for (const [m, o] of acc) for (const e of exps) {
    if (e.recurring ? e.month <= m : e.month === m) o[field[e.category]] += e.amount;
  }

  const rows = [...acc.values()].reverse()
    .filter((o) => o.orders || o.adsGoogle || o.adsManual || o.outils || o.apps || o.autres)
    .map((o) => finalize(o, shop));
  const KEYS = ['orders', 'vente', 'cash', 'produit', 'adsGoogle', 'adsManual', 'outils', 'apps', 'autres', 'tvaDeductible', 'clicks', 'impressions'];
  const total = finalize(rows.reduce((t, r) => {
    for (const k of KEYS) t[k] += r[k];
    return t;
  }, { month: 'Total', ...Object.fromEntries(KEYS.map((k) => [k, 0])) }), shop);
  return { months: rows, total, settings: { vatRate: shop.vat_rate, taxRate: shop.tax_rate, feePct: shop.fee_pct } };
}

function finalize(raw, shop) {
  const o = { ...raw };
  const ads = o.adsGoogle + o.adsManual;
  const fixes = o.outils + o.apps + o.autres;
  const fees = o.vente * shop.fee_pct / 100 + o.orders * shop.fee_fixed;
  const margeBrute = o.vente - ads - o.produit - fixes - fees;
  const tvaCollectee = o.vente * shop.vat_rate / (100 + shop.vat_rate);
  const tva = tvaCollectee - o.tvaDeductible;
  const avantImpot = margeBrute - tva;
  const impot = Math.max(0, avantImpot) * shop.tax_rate / 100;
  const margeNette = avantImpot - impot;
  const pct = (x) => (o.vente > 0 ? round(x / o.vente * 100) : null);
  const contribution = o.vente - o.produit - fees;
  return {
    ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])),
    ads: round(ads), fixes: round(fixes), fees: round(fees),
    margeBrute: round(margeBrute), tvaCollectee: round(tvaCollectee), tva: round(tva),
    impot: round(impot), margeNette: round(margeNette),
    pctPub: pct(ads), pctProduit: pct(o.produit), pctFixes: pct(fixes), pctFees: pct(fees),
    pctMargeBrute: pct(margeBrute), pctTva: pct(tva), pctImpot: pct(impot), pctMargeNette: pct(margeNette),
    rRoi: div(o.vente, ads), cRoi: div(o.cash, ads),
    breakEvenRoi: contribution > 0 && ads > 0 ? round(o.vente / contribution) : null,
    cpa: div(ads, o.orders), aov: div(o.vente, o.orders),
  };
}

/** Table jour par jour d'un mois (comme l'onglet « suivi quotidien »). */
function dailyReport(db, shop, month) {
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = new Date().toISOString().slice(0, 10);
  const days = new Map();
  for (let d = 1; d <= lastDay; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    if (date <= today) days.set(date, { date, google: false, adspend: 0, impressions: 0, clicks: 0, sales: 0, salesAmount: 0, cash: 0, note: '' });
  }
  for (const r of db.prepare('SELECT date, source, cost, clicks, impressions FROM ad_spend WHERE shop_id=? AND substr(date,1,7)=?').all(shop.id, month)) {
    const d = days.get(r.date); if (!d) continue;
    d.adspend += r.cost; d.clicks += r.clicks; d.impressions += r.impressions;
    if (r.source === 'google') d.google = true;
  }
  for (const r of db.prepare(`SELECT date, COUNT(*) n, SUM(gross) gross, SUM(cash) cash FROM orders
    WHERE shop_id=? AND cancelled=0 AND substr(date,1,7)=? GROUP BY date`).all(shop.id, month)) {
    const d = days.get(r.date); if (d) Object.assign(d, { sales: r.n, salesAmount: r.gross, cash: r.cash });
  }
  for (const r of db.prepare('SELECT date, note FROM day_notes WHERE shop_id=? AND substr(date,1,7)=?').all(shop.id, month)) {
    const d = days.get(r.date); if (d) d.note = r.note;
  }
  const calc = (d) => ({
    ...d,
    adspend: round(d.adspend), salesAmount: round(d.salesAmount), cash: round(d.cash),
    cpm: d.impressions > 0 ? round(d.adspend / d.impressions * 1000) : null,
    ctr: d.impressions > 0 ? round(d.clicks / d.impressions * 100) : null,
    cpc: div(d.adspend, d.clicks),
    cpa: div(d.adspend, d.sales),
    pl: round(d.cash - d.adspend),
    rRoi: d.adspend > 0 ? round(d.salesAmount / d.adspend) : null,
    cRoi: d.adspend > 0 ? round(d.cash / d.adspend) : null,
  });
  const list = [...days.values()].reverse();
  const sum = list.reduce((t, d) => {
    for (const k of ['adspend', 'impressions', 'clicks', 'sales', 'salesAmount', 'cash']) t[k] += d[k];
    return t;
  }, { date: 'Total', google: true, adspend: 0, impressions: 0, clicks: 0, sales: 0, salesAmount: 0, cash: 0, note: '' });
  return { days: list.map(calc), total: calc(sum) };
}

const ADDITIVE = ['orders', 'vente', 'cash', 'produit', 'adsGoogle', 'adsManual', 'ads', 'outils', 'apps', 'autres', 'fixes', 'fees',
  'tvaDeductible', 'tvaCollectee', 'tva', 'impot', 'margeBrute', 'margeNette', 'clicks', 'impressions'];

/** Additionne plusieurs rapports mensuels (une par boutique) et recalcule les ratios. */
function consolidate(reports) {
  const t = { month: 'Total' };
  for (const k of ADDITIVE) t[k] = round(reports.reduce((s, r) => s + (r[k] || 0), 0));
  const pct = (x) => (t.vente > 0 ? round(x / t.vente * 100) : null);
  return {
    ...t,
    pctPub: pct(t.ads), pctProduit: pct(t.produit), pctFixes: pct(t.fixes), pctFees: pct(t.fees),
    pctMargeBrute: pct(t.margeBrute), pctTva: pct(t.tva), pctImpot: pct(t.impot), pctMargeNette: pct(t.margeNette),
    rRoi: div(t.vente, t.ads), cRoi: div(t.cash, t.ads), breakEvenRoi: null, cpa: div(t.ads, t.orders), aov: div(t.vente, t.orders),
  };
}

module.exports = { monthlyReport, dailyReport, consolidate };
