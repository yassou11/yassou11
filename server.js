const express = require('express');
const path = require('node:path');
const { openDb, tx } = require('./lib/db');
const { parseAdsCsv } = require('./lib/adscsv');
const { encrypt, decrypt, sign, hashPassword, verifyPassword } = require('./lib/crypto');
const { compare, monthlyReport, weeklyReport, dailyReport, consolidate, addDays, diffDays } = require('./lib/profit');
const { syncShop } = require('./lib/sync');
const { seedDemo } = require('./lib/demo');
const gads = require('./lib/googleads');
const { DOMAIN_RE } = require('./lib/shopify');

function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '3mb' }));   // assez pour un export Google Ads d'un an par campagne et par jour
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
    next();
  });

  // ---------- sessions (cookie signé HMAC) ----------
  const secure = (process.env.BASE_URL || '').startsWith('https');
  const cookieOpts = `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? '; Secure' : ''}`;
  const setSession = (res, uid) => {
    const v = `${uid}.${Date.now() + 30 * 864e5}`;
    res.append('Set-Cookie', `sid=${v}.${sign(v)}; ${cookieOpts}`);
  };
  const readSession = (req) => {
    const m = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '');
    if (!m) return null;
    const [uid, exp, sig] = m[1].split('.');
    if (!sig || sign(`${uid}.${exp}`) !== sig || Number(exp) < Date.now()) return null;
    return Number(uid);
  };
  const auth = (req, res, next) => {
    const uid = readSession(req);
    if (!uid) return res.status(401).json({ error: 'Non connecté' });
    req.uid = uid; next();
  };
  // CSRF : les écritures doivent être du JSON (impossible en formulaire cross-site)
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !req.is('json') && req.path !== '/google/callback')
      return res.status(415).json({ error: 'JSON requis' });
    next();
  });

  const attempts = new Map();
  const throttle = (req, res, next) => {
    const k = req.ip, now = Date.now();
    const a = (attempts.get(k) || []).filter((t) => now - t < 15 * 60e3);
    if (a.length >= 10) return res.status(429).json({ error: 'Trop de tentatives, réessaie dans 15 min' });
    a.push(now); attempts.set(k, a); next();
  };

  app.post('/api/signup', throttle, (req, res) => {
    const { email, password } = req.body || {};
    if (!/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 8)
      return res.status(400).json({ error: 'Email valide et mot de passe de 8 caractères minimum' });
    try {
      const r = db.prepare('INSERT INTO users (email,pw_hash) VALUES (?,?)').run(email.toLowerCase(), hashPassword(password));
      setSession(res, Number(r.lastInsertRowid));
      res.json({ ok: true });
    } catch { res.status(409).json({ error: 'Cet email existe déjà' }); }
  });
  app.post('/api/login', throttle, (req, res) => {
    const { email, password } = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(email || '').toLowerCase());
    if (!u || !verifyPassword(String(password || ''), u.pw_hash)) return res.status(401).json({ error: 'Identifiants incorrects' });
    setSession(res, u.id); res.json({ ok: true });
  });
  app.post('/api/logout', (req, res) => {
    res.append('Set-Cookie', 'sid=; Path=/; Max-Age=0'); res.json({ ok: true });
  });
  app.get('/api/me', auth, (req, res) => {
    const u = db.prepare('SELECT email FROM users WHERE id=?').get(req.uid);
    res.json({ email: u.email, googleConfigured: gads.configured(), version: require('./package.json').version });
  });

  // ---------- boutiques ----------
  const publicShop = (s) => ({
    id: s.id, name: s.name, currency: s.currency, isDemo: !!s.is_demo,
    shopifyDomain: s.shopify_domain, shopifyConnected: !!(s.shopify_token || (s.shopify_client_id && s.shopify_client_secret)),
    shopifyClientId: s.shopify_client_id,
    gadsCustomerId: s.gads_customer_id, gadsLoginCustomerId: s.gads_login_customer_id,
    gadsConnected: !!s.gads_refresh_token, gadsImported: !!s.gads_imported,
    feePct: s.fee_pct, feeFixed: s.fee_fixed, vatRate: s.vat_rate, taxRate: s.tax_rate, shippingCost: s.shipping_cost, defaultCogsPct: s.default_cogs_pct, costUsdPerEur: s.cost_usd_per_eur,
    lastSyncAt: s.last_sync_at, lastSyncError: s.last_sync_error,
  });
  const ownShop = (req, res, next) => {
    const s = db.prepare('SELECT * FROM shops WHERE id=? AND user_id=?').get(Number(req.params.id), req.uid);
    if (!s) return res.status(404).json({ error: 'Boutique introuvable' });
    req.shop = s; next();
  };
  const num = (v, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

  app.get('/api/shops', auth, (req, res) =>
    res.json(db.prepare('SELECT * FROM shops WHERE user_id=? ORDER BY id').all(req.uid).map(publicShop)));

  app.post('/api/shops', auth, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'Nom requis' });
    const demo = !!req.body?.demo;
    const r = db.prepare('INSERT INTO shops (user_id,name,is_demo) VALUES (?,?,?)').run(req.uid, name, demo ? 1 : 0);
    if (demo) seedDemo(db, Number(r.lastInsertRowid));
    res.json({ id: Number(r.lastInsertRowid) });
  });

  app.patch('/api/shops/:id', auth, ownShop, (req, res) => {
    const b = req.body || {}, sets = [], vals = [];
    const put = (col, v) => { sets.push(`${col}=?`); vals.push(v); };
    if (b.name !== undefined) { const n = String(b.name).trim().slice(0, 80); if (!n) return res.status(400).json({ error: 'Nom invalide' }); put('name', n); }
    for (const [key, col, max] of [['feePct','fee_pct',100],['feeFixed','fee_fixed',1000],['shippingCost','shipping_cost',1000],['defaultCogsPct','default_cogs_pct',100],['vatRate','vat_rate',100],['taxRate','tax_rate',100]]) {
      if (b[key] !== undefined) { const n = num(b[key], 0, max); if (n === null) return res.status(400).json({ error: `${key} invalide` }); put(col, n); }
    }
    if (b.costUsdPerEur !== undefined) {    // 0 = coûts en devise de la boutique ; sinon nombre de dollars pour 1 € (ex. 1,15)
      const n = Number(b.costUsdPerEur);
      if (!(n === 0 || (n >= 0.3 && n <= 5))) return res.status(400).json({ error: 'Taux de change invalide (ex. 1,15 pour 1 € = 1,15 $)' });
      put('cost_usd_per_eur', n);
    }
    if (b.shopifyDomain !== undefined) {
      const d = String(b.shopifyDomain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (d && !DOMAIN_RE.test(d)) return res.status(400).json({ error: 'Domaine attendu : ma-boutique.myshopify.com' });
      put('shopify_domain', d || null);
    }
    if (b.shopifyToken) { put('shopify_token', encrypt(String(b.shopifyToken).trim())); put('shopify_client_id', null); put('shopify_client_secret', null); }
    if (b.shopifyClientId !== undefined || b.shopifyClientSecret) {
      const id = String(b.shopifyClientId ?? req.shop.shopify_client_id ?? '').trim();
      if (!/^[\w-]{8,100}$/.test(id)) return res.status(400).json({ error: 'Client ID invalide' });
      put('shopify_client_id', id);
      if (b.shopifyClientSecret) { put('shopify_client_secret', encrypt(String(b.shopifyClientSecret).trim())); put('shopify_token', null); }
    }
    if (b.disconnectShopify) { put('shopify_domain', null); put('shopify_token', null); put('shopify_client_id', null); put('shopify_client_secret', null); }
    if (b.gadsCustomerId !== undefined) {
      const c = String(b.gadsCustomerId).replace(/\D/g, '');
      if (c && c.length !== 10) return res.status(400).json({ error: 'ID Google Ads : 10 chiffres' });
      if ((c || null) !== req.shop.gads_customer_id) put('gads_imported', 0);   // nouveau compte : historique à ré-importer
      put('gads_customer_id', c || null);
    }
    if (b.gadsLoginCustomerId !== undefined) put('gads_login_customer_id', String(b.gadsLoginCustomerId).replace(/\D/g, '') || null);
    if (b.disconnectGoogle) { put('gads_refresh_token', null); put('gads_customer_id', null); put('gads_login_customer_id', null); put('gads_imported', 0); }
    if (sets.length) db.prepare(`UPDATE shops SET ${sets.join(',')} WHERE id=?`).run(...vals, req.shop.id);
    res.json(publicShop(db.prepare('SELECT * FROM shops WHERE id=?').get(req.shop.id)));
  });

  app.delete('/api/shops/:id', auth, ownShop, (req, res) => {
    db.prepare('DELETE FROM shops WHERE id=?').run(req.shop.id); res.json({ ok: true });
  });

  app.post('/api/shops/:id/sync', auth, ownShop, async (req, res) => {
    if (req.shop.is_demo) return res.json({ errors: [] });
    const errors = await syncShop(db, req.shop, num(req.body?.days, 1, 730) || 90);
    res.json({ errors });
  });

  // ---------- Google OAuth ----------
  app.get('/api/shops/:id/google/connect', auth, ownShop, (req, res) => {
    if (!gads.configured()) return res.status(400).send('Google Ads non configuré côté serveur (voir README)');
    const st = `${req.shop.id}.${req.uid}.${Date.now()}`;
    res.redirect(gads.authUrl(`${st}.${sign(st)}`));
  });
  app.get('/api/google/callback', auth, async (req, res) => {
    try {
      const [sid, uid, ts, sig] = String(req.query.state || '').split('.');
      if (sign(`${sid}.${uid}.${ts}`) !== sig || Number(uid) !== req.uid || Date.now() - Number(ts) > 600e3) throw new Error('État OAuth invalide');
      const shop = db.prepare('SELECT id FROM shops WHERE id=? AND user_id=?').get(Number(sid), req.uid);
      if (!shop) throw new Error('Boutique introuvable');
      const tok = await gads.exchangeCode(String(req.query.code));
      if (!tok.refresh_token) throw new Error('Pas de refresh token reçu');
      db.prepare('UPDATE shops SET gads_refresh_token=? WHERE id=?').run(encrypt(tok.refresh_token), shop.id);
      res.redirect('/#connexions');
    } catch (e) { res.status(400).send('Erreur Google : ' + String(e.message).replace(/[<>&]/g, '')); }
  });

  // Import d'un export CSV téléchargé depuis Google Ads (aucune connexion au compte Google)
  app.post('/api/shops/:id/google/import-csv', auth, ownShop, (req, res) => {
    const text = req.body?.csv;
    if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Fichier vide' });
    let p;
    try { p = parseAdsCsv(text); } catch (e) { return res.status(400).json({ error: e.message }); }
    const keptManual = db.prepare(`SELECT COUNT(*) n FROM ad_spend WHERE shop_id=? AND source='manual' AND date BETWEEN ? AND ?`).get(req.shop.id, p.from, p.to).n;
    tx(db, () => {
      const up = db.prepare(`INSERT OR REPLACE INTO ad_spend (shop_id,date,source,cost,clicks,impressions,conv_value) VALUES (?,?,'google',?,?,?,0)`);
      for (const r of p.rows) up.run(req.shop.id, r.date, r.cost, r.clicks, r.impressions);
    });
    res.json({ days: p.rows.length, from: p.from, to: p.to, ...p.totals, skipped: p.skipped, keptManual, hasClicks: p.hasClicks, hasImpressions: p.hasImpressions });
  });

  app.get('/api/shops/:id/google/accounts', auth, ownShop, async (req, res) => {
    if (!req.shop.gads_refresh_token) return res.status(400).json({ error: 'Google non connecté' });
    try { res.json(await gads.listAccounts(decrypt(req.shop.gads_refresh_token))); }
    catch (e) { res.status(502).json({ error: e.message }); }
  });

  // ---------- rapports (période à dates libres) ----------
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v));
  const rangeOf = (q) => {
    const today = new Date().toISOString().slice(0, 10);
    let to = isDate(q.to) ? q.to : today;
    let from = isDate(q.from) ? q.from : to.slice(0, 8) + '01';
    if (from > to) [from, to] = [to, from];
    if (diffDays(from, to) > 800) from = addDays(to, -800);
    return { from, to };
  };
  app.get('/api/shops/:id/report', auth, ownShop, (req, res) => {
    const { from, to } = rangeOf(req.query);
    res.json(compare(db, req.shop, from, to));
  });
  app.get('/api/shops/:id/history', auth, ownShop, (req, res) => {
    const n = Math.min(24, Math.max(1, Number(req.query.months) || 6));
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - (n - 1));
    res.json(monthlyReport(db, req.shop, d.toISOString().slice(0, 7), new Date().toISOString().slice(0, 7)));
  });
  // Récap semaine par semaine (lundi → dimanche)
  app.get('/api/shops/:id/weekly', auth, ownShop, (req, res) => {
    const n = Math.min(52, Math.max(1, Math.floor(Number(req.query.weeks)) || 12));
    res.json(weeklyReport(db, req.shop, n));
  });
  // Vue consolidée : toutes les boutiques de l'utilisateur sur la même période
  app.get('/api/overview', auth, (req, res) => {
    const { from, to } = rangeOf(req.query);
    const shops = db.prepare('SELECT * FROM shops WHERE user_id=? ORDER BY id').all(req.uid);
    const reports = shops.map((s) => ({ shop: s, c: compare(db, s, from, to) }));
    const rows = reports.map(({ shop: s, c }) => ({ id: s.id, name: s.name, currency: s.currency, isDemo: !!s.is_demo, ...c.current }));
    res.json({
      from, to, days: reports[0]?.c.days ?? diffDays(from, to) + 1, shops: rows,
      total: consolidate(rows), previous: consolidate(reports.map(({ c }) => c.previous)),
      hasData: reports.some(({ c }) => c.hasData), currencies: [...new Set(shops.map((s) => s.currency))],
    });
  });

  // ---------- suivi quotidien ----------
  app.get('/api/shops/:id/daily', auth, ownShop, (req, res) => {
    const { from, to } = rangeOf(req.query);
    res.json(dailyReport(db, req.shop, from, to));
  });
  // Saisie manuelle d'un jour : pub hors Google (source 'manual') + note
  app.put('/api/shops/:id/daily/:date', auth, ownShop, (req, res) => {
    const date = req.params.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Date invalide' });
    const b = req.body || {};
    if (b.note !== undefined) {
      const n = String(b.note).trim().slice(0, 300);
      if (n) db.prepare('INSERT OR REPLACE INTO day_notes (shop_id,date,note) VALUES (?,?,?)').run(req.shop.id, date, n);
      else db.prepare('DELETE FROM day_notes WHERE shop_id=? AND date=?').run(req.shop.id, date);
    }
    if (b.adspend !== undefined || b.impressions !== undefined || b.clicks !== undefined) {
      const hasGoogle = db.prepare(`SELECT 1 FROM ad_spend WHERE shop_id=? AND date=? AND source='google'`).get(req.shop.id, date);
      if (hasGoogle) return res.status(409).json({ error: 'Ce jour est rempli automatiquement par Google Ads' });
      const cost = num(b.adspend ?? 0, 0, 1e9), imp = num(b.impressions ?? 0, 0, 1e12), clk = num(b.clicks ?? 0, 0, 1e12);
      if (cost === null || imp === null || clk === null) return res.status(400).json({ error: 'Valeurs invalides' });
      if (cost || imp || clk) db.prepare(`INSERT OR REPLACE INTO ad_spend (shop_id,date,source,cost,clicks,impressions) VALUES (?,?,'manual',?,?,?)`).run(req.shop.id, date, cost, Math.round(clk), Math.round(imp));
      else db.prepare(`DELETE FROM ad_spend WHERE shop_id=? AND date=? AND source='manual'`).run(req.shop.id, date);
    }
    res.json({ ok: true });
  });

  // ---------- dépenses manuelles ----------
  app.get('/api/shops/:id/expenses', auth, ownShop, (req, res) =>
    res.json(db.prepare('SELECT id,month,category,label,amount,recurring,unit,base FROM expenses WHERE shop_id=? ORDER BY category, month DESC, id DESC').all(req.shop.id)));
  app.post('/api/shops/:id/expenses', auth, ownShop, (req, res) => {
    const { month, category, label, amount, recurring, unit, base } = req.body || {};
    const pct = unit === 'pct';
    const a = num(amount, 0, pct ? 100 : 1e9);
    if (!/^\d{4}-\d{2}$/.test(month) || !['ads', 'tools', 'apps', 'other', 'vat', 'social', 'import'].includes(category) || !String(label || '').trim() || a === null)
      return res.status(400).json({ error: pct ? 'Mois, catégorie, libellé et taux (0 à 100 %) requis' : 'Mois, catégorie, libellé et montant requis' });
    if (pct && ['ads', 'vat'].includes(category)) return res.status(400).json({ error: 'Cette catégorie se saisit en montant fixe' });
    db.prepare('INSERT INTO expenses (shop_id,month,category,label,amount,recurring,unit,base) VALUES (?,?,?,?,?,?,?,?)')
      .run(req.shop.id, month, category, String(label).trim().slice(0, 80), a, recurring && category !== 'ads' && category !== 'vat' ? 1 : 0,
        pct ? 'pct' : 'amount', ['vente', 'cash', 'produit'].includes(base) ? base : 'vente');
    res.json({ ok: true });
  });
  app.delete('/api/shops/:id/expenses/:eid', auth, ownShop, (req, res) => {
    db.prepare('DELETE FROM expenses WHERE id=? AND shop_id=?').run(Number(req.params.eid), req.shop.id); res.json({ ok: true });
  });

  // ---------- coûts produits ----------
  app.get('/api/shops/:id/products', auth, ownShop, (req, res) => {
    res.json(db.prepare(`
      SELECT i.sku, MAX(i.title) title, ROUND(AVG(i.unit_price),2) price,
             ROUND(MAX(i.unit_cost),2) shopifyCost, pc.cost overrideCost, SUM(i.qty) sold
      FROM order_items i LEFT JOIN product_costs pc ON pc.shop_id=i.shop_id AND pc.sku=i.sku
      WHERE i.shop_id=? AND i.sku != '' GROUP BY i.sku ORDER BY sold DESC`).all(req.shop.id));
  });
  app.put('/api/shops/:id/products/:sku', auth, ownShop, (req, res) => {
    const c = req.body?.cost;
    if (c === null || c === '') db.prepare('DELETE FROM product_costs WHERE shop_id=? AND sku=?').run(req.shop.id, req.params.sku);
    else {
      const n = num(c, 0, 1e6); if (n === null) return res.status(400).json({ error: 'Coût invalide' });
      db.prepare('INSERT OR REPLACE INTO product_costs (shop_id,sku,cost) VALUES (?,?,?)').run(req.shop.id, req.params.sku, n);
    }
    res.json({ ok: true });
  });

  // Paliers de coût par quantité (achats groupés chez le fournisseur) : pour chaque produit, coût TOTAL pour 1, 2, 3… pièces
  app.get('/api/shops/:id/tiers', auth, ownShop, (req, res) => {
    const rows = db.prepare('SELECT title, qty, cost FROM product_tiers WHERE shop_id=? ORDER BY title, qty').all(req.shop.id);
    const grouped = [];
    for (const r of rows) {
      let g = grouped[grouped.length - 1];
      if (!g || g.title !== r.title) { g = { title: r.title, tiers: [] }; grouped.push(g); }
      g.tiers.push({ qty: r.qty, cost: r.cost });
    }
    const titles = db.prepare(`SELECT title, SUM(qty) sold, ROUND(AVG(unit_price),2) price FROM order_items WHERE shop_id=? AND title != '' GROUP BY title ORDER BY sold DESC`).all(req.shop.id);
    res.json({ products: grouped, titles });
  });
  app.put('/api/shops/:id/tiers', auth, ownShop, (req, res) => {
    const title = String(req.body?.title || '').trim().slice(0, 200);
    const tiers = Array.isArray(req.body?.tiers) ? req.body.tiers : [];
    if (!title) return res.status(400).json({ error: 'Choisis un produit' });
    if (tiers.length > 20) return res.status(400).json({ error: '20 paliers maximum' });
    const clean = new Map();
    for (const t of tiers) {
      const q = Number(t?.qty), c = num(t?.cost, 0, 1e6);
      if (!Number.isInteger(q) || q < 1 || q > 1000 || c === null) return res.status(400).json({ error: 'Quantité (entier ≥ 1) et coût (≥ 0) attendus pour chaque palier' });
      clean.set(q, c);
    }
    tx(db, () => {
      db.prepare('DELETE FROM product_tiers WHERE shop_id=? AND title=?').run(req.shop.id, title);
      const ins = db.prepare('INSERT INTO product_tiers (shop_id,title,qty,cost) VALUES (?,?,?,?)');
      for (const [q, c] of clean) ins.run(req.shop.id, title, q, c);
    });
    res.json({ ok: true });
  });

  app.use(express.static(path.join(__dirname, 'public')));
  return app;
}

if (require.main === module) {
  const db = openDb(process.env.DB_PATH || path.join(__dirname, 'data', 'app.db'));
  const app = createApp(db);
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => console.log(`Shop Profit v${require('./package.json').version} sur http://localhost:${port}  (dossier : ${__dirname})`));
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\n⚠ Le port ${port} est déjà utilisé : une AUTRE copie de l'app tourne encore (autre fenêtre du Terminal ?).\n  Ferme-la avec Ctrl + C (ou quitte le Terminal avec Cmd + Q), puis relance : node server.js\n  Sinon, lance celle-ci sur un autre port : PORT=3001 node server.js\n`);
      process.exit(1);
    }
    throw e;
  });
  // Synchronisation automatique :
  //  - complète (45 jours) 5 s après le démarrage, puis toutes les heures ;
  //  - rapide chaque minute : Shopify = seulement les commandes modifiées ; Google Ads (hier + aujourd'hui) toutes les 5 min.
  let syncing = false, tick = 0;
  const syncAll = async (opts = {}) => {
    if (syncing) return;
    syncing = true;
    try {
      for (const s of db.prepare('SELECT * FROM shops WHERE is_demo=0').all()) {
        if (!s.shopify_domain && !s.gads_customer_id) continue;
        try { await syncShop(db, s, 45, opts); } catch (e) { console.error('sync', s.id, e.message); }
      }
    } finally { syncing = false; }
  };
  setTimeout(() => syncAll(), 5000).unref();
  setInterval(() => syncAll(), 3600e3).unref();
  setInterval(() => syncAll({ quick: true, google: ++tick % 5 === 0 }), 60e3).unref();
}

module.exports = { createApp };
