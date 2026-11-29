const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const div = (a, b) => (b > 0 ? round(a / b) : null);
const pad = (n) => String(n).padStart(2, '0');

// ---------- dates (YYYY-MM-DD, calculées en UTC) ----------
const parse = (s) => new Date(s + 'T00:00:00Z');
const fmt = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => fmt(new Date(parse(s).getTime() + n * 864e5));
const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5); // b - a
const daysInMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const monthsBetween = (fromYm, toYm) => {
  const out = []; let [y, m] = fromYm.split('-').map(Number); const [ty, tm] = toYm.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${pad(m)}`); if (++m > 12) { m = 1; y++; } }
  return out;
};

const CHARGE_FIELD = { ads: 'adsManual', tools: 'outils', apps: 'apps', other: 'autres', vat: 'tvaDeductible', social: 'social', import: 'importFees' };

/**
 * Cumuls bruts d'une boutique entre deux dates incluses.
 * Les charges saisies au mois sont proratisées au nombre de jours de la période
 * (récurrentes : chaque mois depuis leur mois de départ).
 */
/** Paliers de coût par quantité : Map(titre du produit -> [{qty, cost}] triés), cost = coût TOTAL pour cette quantité. */
function loadTiers(db, shopId) {
  const m = new Map();
  for (const r of db.prepare('SELECT title, qty, cost FROM product_tiers WHERE shop_id=? ORDER BY title, qty').all(shopId)) {
    if (!m.has(r.title)) m.set(r.title, []);
    m.get(r.title).push({ qty: r.qty, cost: r.cost });
  }
  return m;
}

/**
 * Coût d'une ligne de commande pour `qty` pièces avec des paliers (ex. 1 → 8,60 · 2 → 12,80 · 3 → 16,90).
 * Quantité sans palier exact : coût moyen par pièce du palier immédiatement inférieur (ou du plus petit palier).
 */
function tierCost(tiers, qty) {
  const exact = tiers.find((t) => t.qty === qty);
  if (exact) return exact.cost;
  const ref = [...tiers].reverse().find((t) => t.qty < qty) || tiers[0];
  return ref.cost / ref.qty * qty;
}

/**
 * `fx` = multiplicateur pour convertir en devise de la boutique les coûts saisis dans l'app (ex. coûts en dollars : 1 / 1,15).
 * Il ne touche ni le coût Shopify (déjà dans la devise de la boutique) ni le pourcentage par défaut.
 */
function lineCost(l, tiers, defaultPct, fx = 1) {
  if (l.override != null) return l.qty * l.override * fx;
  if (tiers && tiers.length) return tierCost(tiers, l.qty) * fx;
  if (l.unit_cost > 0) return l.qty * l.unit_cost;
  return l.qty * l.unit_price * defaultPct / 100;
}

/** Bases de calcul d'une période : commandes, vente (TTC), encaissé et coût produit (livraison incluse). */
function bases(db, shop, from, to) {
  const ord = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(gross),0) vente, COALESCE(SUM(cash),0) cash
    FROM orders WHERE shop_id=? AND cancelled=0 AND date BETWEEN ? AND ?`).get(shop.id, from, to);
  // Coût produit, ligne par ligne : coût manuel (SKU) > paliers par quantité (produit) > coût Shopify > % par défaut du prix
  const lines = db.prepare(`
    SELECT i.title, i.qty, i.unit_price, i.unit_cost, pc.cost AS override
    FROM order_items i JOIN orders o ON o.shop_id=i.shop_id AND o.order_id=i.order_id
    LEFT JOIN product_costs pc ON pc.shop_id=i.shop_id AND pc.sku=i.sku AND i.sku != ''
    WHERE i.shop_id=? AND o.cancelled=0 AND o.date BETWEEN ? AND ?`).all(shop.id, from, to);
  const tiers = loadTiers(db, shop.id);
  let cogs = 0;
  const fx = shop.cost_usd_per_eur > 0 ? 1 / shop.cost_usd_per_eur : 1;          // coûts saisis en dollars -> euros
  for (const l of lines) cogs += lineCost(l, tiers.get(l.title), shop.default_cogs_pct, fx);
  return { n: ord.n, vente: ord.vente, cash: ord.cash, produit: ord.n * shop.shipping_cost + cogs };
}

function aggregate(db, shop, from, to) {
  const o = {
    month: from, orders: 0, vente: 0, cash: 0, produit: 0, adsGoogle: 0, adsManual: 0,
    outils: 0, apps: 0, autres: 0, social: 0, importFees: 0, tvaDeductible: 0, clicks: 0, impressions: 0,
  };
  const b = bases(db, shop, from, to);
  o.orders = b.n; o.vente = b.vente; o.cash = b.cash; o.produit = b.produit;

  for (const r of db.prepare(`SELECT source, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp
    FROM ad_spend WHERE shop_id=? AND date BETWEEN ? AND ? GROUP BY source`).all(shop.id, from, to)) {
    o[r.source === 'google' ? 'adsGoogle' : 'adsManual'] += r.cost;
    o.clicks += r.clicks; o.impressions += r.imp;
  }

  // Charges : montant fixe (proratisé au nombre de jours) ou pourcentage appliqué aux ventes / encaissements / coût produit réels
  const exps = db.prepare('SELECT month, category, amount, recurring, unit, base FROM expenses WHERE shop_id=? AND month<=?').all(shop.id, to.slice(0, 7));
  for (const m of monthsBetween(from.slice(0, 7), to.slice(0, 7))) {
    const start = from > `${m}-01` ? from : `${m}-01`;
    const endM = `${m}-${pad(daysInMonth(m))}`;
    const end = to < endM ? to : endM;
    const factor = (diffDays(start, end) + 1) / daysInMonth(m);
    let mb = null;
    for (const e of exps) {
      if (!(e.recurring ? e.month <= m : e.month === m)) continue;
      if (e.unit === 'pct') {
        mb = mb || bases(db, shop, start, end);
        o[CHARGE_FIELD[e.category]] += e.amount / 100 * (e.base === 'cash' ? mb.cash : e.base === 'produit' ? mb.produit : mb.vente);
      } else o[CHARGE_FIELD[e.category]] += e.amount * factor;
    }
  }
  return o;
}

/**
 * Récap (même logique que le tableur) :
 *   Marge brute = VENTE − ADS − PRODUIT − charges fixes − frais de paiement
 *   TVA         = TVA collectée (VENTE × t/(1+t)) − TVA déductible saisie
 *   Impôt       = IS × max(0, marge brute − TVA)
 *   Marge nette = marge brute − TVA − impôt
 * Aucun taux n'est imposé : à 0 (non renseigné), la ligne correspondante vaut 0.
 */
function finalize(raw, shop) {
  const o = { ...raw };
  const ads = o.adsGoogle + o.adsManual;
  const fixes = o.outils + o.apps + o.autres;
  const fees = o.vente * shop.fee_pct / 100 + o.orders * shop.fee_fixed;
  const margeBrute = o.vente - ads - o.produit - o.importFees - fixes - fees;   // import / douane = coût d'achat
  const tvaCollectee = o.vente * shop.vat_rate / (100 + shop.vat_rate);
  const tva = tvaCollectee - o.tvaDeductible;
  const avantImpot = margeBrute - tva;
  const impot = Math.max(0, avantImpot) * shop.tax_rate / 100;
  const margeNette = avantImpot - impot - o.social;                             // cotisations (URSSAF) après impôt
  const pct = (x) => (o.vente > 0 ? round(x / o.vente * 100) : null);
  // Ce qu'il reste avant la pub et les charges fixes : sert au ROI seuil (cotisations et TVA ne dépendent pas de la pub)
  const contribution = o.vente - o.produit - o.importFees - fees - o.social - Math.max(0, tva);
  return {
    ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v])),
    ads: round(ads), fixes: round(fixes), fees: round(fees),
    margeBrute: round(margeBrute), tvaCollectee: round(tvaCollectee), tva: round(tva),
    impot: round(impot), margeNette: round(margeNette),
    pctPub: pct(ads), pctProduit: pct(o.produit), pctFixes: pct(fixes), pctFees: pct(fees),
    pctMargeBrute: pct(margeBrute), pctTva: pct(tva), pctImpot: pct(impot), pctMargeNette: pct(margeNette),
    pctImport: pct(o.importFees), pctSocial: pct(o.social),
    rRoi: div(o.vente, ads), cRoi: div(o.cash, ads),
    breakEvenRoi: contribution > 0 && ads > 0 ? round(o.vente / contribution) : null,
    cpa: div(ads, o.orders), aov: div(o.vente, o.orders),
  };
}

const settingsOf = (shop) => ({ vatRate: shop.vat_rate, taxRate: shop.tax_rate, feePct: shop.fee_pct });
const hasData = (db, shopId) => !!db.prepare(`SELECT 1 FROM orders WHERE shop_id=? UNION ALL SELECT 1 FROM ad_spend WHERE shop_id=?
  UNION ALL SELECT 1 FROM expenses WHERE shop_id=? LIMIT 1`).get(shopId, shopId, shopId);

/** Période choisie + période précédente de même durée (pour les variations). */
function compare(db, shop, from, to) {
  const days = diffDays(from, to) + 1;
  const prevTo = addDays(from, -1), prevFrom = addDays(prevTo, -(days - 1));
  return {
    from, to, days, prevFrom, prevTo, settings: settingsOf(shop), hasData: hasData(db, shop.id),
    current: finalize(aggregate(db, shop, from, to), shop),
    previous: finalize(aggregate(db, shop, prevFrom, prevTo), shop),
  };
}

const ROW_KEYS = ['orders', 'vente', 'cash', 'produit', 'adsGoogle', 'adsManual', 'outils', 'apps', 'autres', 'social', 'importFees', 'tvaDeductible', 'clicks', 'impressions'];

/** Historique mois par mois (mois sans aucune activité masqués). */
function monthlyReport(db, shop, fromMonth, toMonth) {
  const rows = monthsBetween(fromMonth, toMonth).reverse().map((m) => {
    const raw = aggregate(db, shop, `${m}-01`, `${m}-${pad(daysInMonth(m))}`);
    raw.month = m; return raw;
  }).filter((o) => o.orders || o.adsGoogle || o.adsManual || o.outils || o.apps || o.autres || o.social || o.importFees).map((o) => finalize(o, shop));
  const total = finalize(rows.reduce((t, r) => { for (const k of ROW_KEYS) t[k] += r[k]; return t; },
    { month: 'Total', ...Object.fromEntries(ROW_KEYS.map((k) => [k, 0])) }), shop);
  return { months: rows, total, settings: settingsOf(shop) };
}

/** Table jour par jour (jusqu'à aujourd'hui, 400 jours max). */
function dailyReport(db, shop, from, to) {
  const today = fmt(new Date());
  if (to > today) to = today;
  if (diffDays(from, to) > 399) from = addDays(to, -399);
  const days = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { date: d, google: false, adspend: 0, impressions: 0, clicks: 0, sales: 0, salesAmount: 0, cash: 0, note: '' });
  for (const r of db.prepare('SELECT date, source, cost, clicks, impressions FROM ad_spend WHERE shop_id=? AND date BETWEEN ? AND ?').all(shop.id, from, to)) {
    const d = days.get(r.date); if (!d) continue;
    d.adspend += r.cost; d.clicks += r.clicks; d.impressions += r.impressions;
    if (r.source === 'google') d.google = true;
  }
  for (const r of db.prepare(`SELECT date, COUNT(*) n, SUM(gross) gross, SUM(cash) cash FROM orders
    WHERE shop_id=? AND cancelled=0 AND date BETWEEN ? AND ? GROUP BY date`).all(shop.id, from, to)) {
    const d = days.get(r.date); if (d) Object.assign(d, { sales: r.n, salesAmount: r.gross, cash: r.cash });
  }
  for (const r of db.prepare('SELECT date, note FROM day_notes WHERE shop_id=? AND date BETWEEN ? AND ?').all(shop.id, from, to)) {
    const d = days.get(r.date); if (d) d.note = r.note;
  }
  const calc = (d) => ({
    ...d,
    adspend: round(d.adspend), salesAmount: round(d.salesAmount), cash: round(d.cash),
    cpm: d.impressions > 0 ? round(d.adspend / d.impressions * 1000) : null,
    ctr: d.impressions > 0 ? round(d.clicks / d.impressions * 100) : null,
    cpc: div(d.adspend, d.clicks), cpa: div(d.adspend, d.sales),
    pl: round(d.cash - d.adspend),
    rRoi: d.adspend > 0 ? round(d.salesAmount / d.adspend) : null,
    cRoi: d.adspend > 0 ? round(d.cash / d.adspend) : null,
  });
  const list = [...days.values()].reverse();
  const sum = list.reduce((t, d) => { for (const k of ['adspend', 'impressions', 'clicks', 'sales', 'salesAmount', 'cash']) t[k] += d[k]; return t; },
    { date: 'Total', google: true, adspend: 0, impressions: 0, clicks: 0, sales: 0, salesAmount: 0, cash: 0, note: '' });
  return { days: list.map(calc), total: calc(sum) };
}

const ADDITIVE = ['orders', 'vente', 'cash', 'produit', 'adsGoogle', 'adsManual', 'ads', 'outils', 'apps', 'autres', 'fixes', 'fees',
  'social', 'importFees', 'tvaDeductible', 'tvaCollectee', 'tva', 'impot', 'margeBrute', 'margeNette', 'clicks', 'impressions'];

/** Additionne plusieurs rapports (une par boutique) et recalcule les ratios. */
function consolidate(reports) {
  const t = { month: 'Total' };
  for (const k of ADDITIVE) t[k] = round(reports.reduce((s, r) => s + (r[k] || 0), 0));
  const pct = (x) => (t.vente > 0 ? round(x / t.vente * 100) : null);
  return {
    ...t,
    pctPub: pct(t.ads), pctProduit: pct(t.produit), pctFixes: pct(t.fixes), pctFees: pct(t.fees),
    pctMargeBrute: pct(t.margeBrute), pctTva: pct(t.tva), pctImpot: pct(t.impot), pctMargeNette: pct(t.margeNette),
    pctImport: pct(t.importFees), pctSocial: pct(t.social),
    rRoi: div(t.vente, t.ads), cRoi: div(t.cash, t.ads), breakEvenRoi: null, cpa: div(t.ads, t.orders), aov: div(t.vente, t.orders),
  };
}

/**
 * Récap par semaine (lundi → dimanche), de la plus récente à la plus ancienne.
 * La semaine en cours est partielle : elle s'arrête à aujourd'hui (`until`) et porte `partial: true`.
 */
function weeklyReport(db, shop, weeks = 12, today = fmt(new Date())) {
  const dow = parse(today).getUTCDay();                  // 0 = dimanche
  const monday = addDays(today, -((dow + 6) % 7));
  const rows = [];
  for (let i = 0; i < weeks; i++) {
    const from = addDays(monday, -7 * i), to = addDays(from, 6), until = to > today ? today : to;
    rows.push({ from, to, until, partial: to > today, ...finalize(aggregate(db, shop, from, until), shop) });
  }
  return { weeks: rows, total: consolidate(rows) };
}

module.exports = { weeklyReport, tierCost, aggregate, finalize, compare, monthlyReport, dailyReport, consolidate, hasData, addDays, diffDays };
