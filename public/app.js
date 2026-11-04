const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { me: null, shops: [], shopId: null, tab: 'dashboard', range: 6 };

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Erreur ' + r.status);
  return j;
}
const shop = () => state.shops.find((s) => s.id === state.shopId);
const money = (n, d = 0) => n == null ? '–' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: (shop() || state.shops[0])?.currency || 'EUR', maximumFractionDigits: d }).format(n);
const pct = (n) => n == null ? '–' : n.toFixed(2).replace('.', ',') + '%';
const xr = (n) => n == null ? '–' : n.toFixed(2).replace('.', ',') + 'x';
const num2 = (n) => n == null ? '–' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);
const cls = (n) => n > 0 ? 'good' : n < 0 ? 'bad' : '';

async function boot() {
  try { state.me = await api('/me'); } catch { return renderLogin(); }
  state.shops = await api('/shops');
  if (!(state.shopId === 'all' && state.shops.length > 1) && !state.shops.find((s) => s.id === state.shopId)) state.shopId = state.shops[0]?.id ?? null;
  if (location.hash === '#connexions') state.tab = 'connexions';
  render();
}

function renderLogin(msg = '') {
  $('#app').innerHTML = `<form class="card login" id="f">
    <h2>Shop Profit</h2><p class="mute">Suis la rentabilité réelle de tes boutiques.</p>
    <div class="row"><label style="flex:1">Email<input name="email" type="email" required autocomplete="email"></label></div>
    <div class="row"><label style="flex:1">Mot de passe (8+ caractères)<input name="password" type="password" required minlength="8" autocomplete="current-password"></label></div>
    <div class="err">${esc(msg)}</div>
    <div class="row"><button class="btn" data-m="login">Se connecter</button><button class="btn sec" data-m="signup">Créer un compte</button></div></form>`;
  $('#f').onsubmit = (e) => e.preventDefault();
  document.querySelectorAll('#f button').forEach((b) => b.onclick = async () => {
    const f = $('#f'); if (!f.reportValidity()) return;
    try { await api('/' + b.dataset.m, 'POST', { email: f.email.value, password: f.password.value }); boot(); }
    catch (e) { renderLogin(e.message); }
  });
}

function render() {
  const tabs = [['dashboard', 'Tableau de bord'], ['depenses', 'Dépenses'], ['produits', 'Coûts produits'], ['connexions', 'Connexions'], ['reglages', 'Réglages']];
  $('#app').innerHTML = `<header><h1>💰 Shop Profit</h1>
    <select id="sel">${state.shops.length > 1 ? `<option value="all" ${state.shopId === 'all' ? 'selected' : ''}>★ Toutes les boutiques</option>` : ''}${state.shops.map((s) => `<option value="${s.id}" ${s.id === state.shopId ? 'selected' : ''}>${esc(s.name)}${s.isDemo ? ' (démo)' : ''}</option>`).join('')}</select>
    <button class="btn sec" id="add">+ Boutique</button><button class="btn sec" id="demo">Boutique démo</button>
    <span style="flex:1"></span><span class="mute">${esc(state.me.email)}</span><button class="btn sec" id="out">Déconnexion</button></header>
    <main>${state.shopId === 'all' ? '<div id="view"></div>' : shop() ? `<nav>${tabs.map(([k, l]) => `<button data-t="${k}" class="${state.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav><div id="view"></div>`
      : '<div class="card">Crée ta première boutique avec « + Boutique », ou teste avec « Boutique démo ».</div>'}</main>`;
  $('#sel').onchange = (e) => { state.shopId = e.target.value === 'all' ? 'all' : Number(e.target.value); render(); };
  $('#out').onclick = async () => { await api('/logout', 'POST', {}); renderLogin(); };
  $('#add').onclick = async () => { const name = prompt('Nom de la boutique ?'); if (name) { const r = await api('/shops', 'POST', { name }); state.shopId = r.id; state.tab = 'connexions'; boot(); } };
  $('#demo').onclick = async () => { const r = await api('/shops', 'POST', { name: 'Boutique démo', demo: true }); state.shopId = r.id; state.tab = 'dashboard'; boot(); };
  document.querySelectorAll('nav button').forEach((b) => b.onclick = () => { state.tab = b.dataset.t; render(); });
  if (state.shopId === 'all') overview($('#view'));
  else if (shop()) ({ dashboard, depenses, produits, connexions, reglages })[state.tab]($('#view'));
}

const box = (l, val, c = '') => `<div class="rb ${c}"><small>${l}</small><b>${val}</b></div>`;
const big = (l, val, p) => `<div class="big"><span>${l}</span><b class="${cls(val)}">${money(val, 2)}</b><small>${pct(p)}</small></div>`;

async function overview(v) {
  const month = state.month || (state.month = new Date().toISOString().slice(0, 7));
  const o = await api(`/overview?month=${month}`);
  const m = o.total;
  const rows = [...o.shops].sort((a, b) => b.margeNette - a.margeNette);
  v.innerHTML = `
  <div class="row"><label>Mois<input type="month" id="mo" value="${month}"></label>
    <span class="pill">${o.shops.length} boutiques</span></div>
  ${o.currencies.length > 1 ? `<div class="err">⚠ Devises différentes (${o.currencies.join(', ')}) : les montants sont additionnés sans conversion.</div>` : ''}
  <div class="card"><h2>Toutes les boutiques · ${month}</h2><div class="recap">
    <div class="r3">${box('ADS', money(m.ads, 2), 'red')}${box('PRODUIT', money(m.produit, 2), 'red')}${box('VENTE', money(m.vente, 2), 'green')}</div>
    ${big('MARGE BRUT', m.margeBrute, m.pctMargeBrute)}${big('MARGE NET', m.margeNette, m.pctMargeNette)}
    <div class="r2">${box('TVA', money(m.tva, 2))}${box('IMPÔT', money(m.impot, 2))}</div>
    <div class="r4">${box('COÛT PUB', pct(m.pctPub))}${box('COÛT PROD', pct(m.pctProduit))}${box('COÛT APP/OUTILS', pct(m.pctFixes))}${box('FRAIS PAIEMENT', pct(m.pctFees))}</div>
    <div class="r4">${box('MARGE BRUT', pct(m.pctMargeBrute))}${box('COÛT TVA', pct(m.pctTva))}${box('COÛT IS', pct(m.pctImpot))}${box('MARGE NET', pct(m.pctMargeNette))}</div>
    <div class="r4">${box('R-ROI', xr(m.rRoi))}${box('C-ROI', xr(m.cRoi))}${box('CPA', money(m.cpa, 2))}${box('Panier moyen', money(m.aov, 2))}</div>
  </div></div>
  <div class="card"><h2>Comparatif par boutique</h2><div class="scroll"><table><thead><tr><th>Boutique</th><th>Cmd</th><th>Vente</th><th>Ads</th><th>Produit</th><th>Charges fixes</th><th>Marge brut</th><th>Marge net</th><th>Net %</th><th>R-ROI</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><a href="#" data-go="${r.id}">${esc(r.name)}${r.isDemo ? ' (démo)' : ''}</a></td><td>${r.orders}</td><td>${money(r.vente)}</td><td>${money(r.ads)}</td><td>${money(r.produit)}</td><td>${money(r.fixes)}</td><td class="${cls(r.margeBrute)}">${money(r.margeBrute)}</td><td class="${cls(r.margeNette)}">${money(r.margeNette)}</td><td>${pct(r.pctMargeNette)}</td><td>${xr(r.rRoi)}</td></tr>`).join('')}
    <tr class="total"><td>Total</td><td>${m.orders}</td><td>${money(m.vente)}</td><td>${money(m.ads)}</td><td>${money(m.produit)}</td><td>${money(m.fixes)}</td><td class="${cls(m.margeBrute)}">${money(m.margeBrute)}</td><td class="${cls(m.margeNette)}">${money(m.margeNette)}</td><td>${pct(m.pctMargeNette)}</td><td>${xr(m.rRoi)}</td></tr>
    </tbody></table></div><p class="mute">Clique sur le nom d'une boutique pour ouvrir son détail (suivi quotidien, dépenses, connexions).</p></div>`;
  $('#mo').onchange = (e) => { if (e.target.value) { state.month = e.target.value; overview(v); } };
  v.querySelectorAll('[data-go]').forEach((a) => a.onclick = (e) => { e.preventDefault(); state.shopId = Number(a.dataset.go); state.tab = 'dashboard'; render(); });
}

async function dashboard(v) {
  const month = state.month || (state.month = new Date().toISOString().slice(0, 7));
  const from = new Date(); from.setMonth(from.getMonth() - state.range + 1);
  const hf = from.toISOString().slice(0, 7);
  const [rm, hist, daily] = await Promise.all([
    api(`/shops/${state.shopId}/report?from=${month}&to=${month}`),
    api(`/shops/${state.shopId}/report?from=${hf}`),
    api(`/shops/${state.shopId}/daily?month=${month}`),
  ]);
  const m = rm.months[0] || rm.total, set = rm.settings;
  const d = daily.days, T = daily.total;
  const cell = (r, k, unit) => r.google || r.date === 'Total'
    ? (unit ? money(r[k], 2) : num2(r[k]))
    : `<input class="mini" type="number" step="${unit ? '0.01' : '1'}" min="0" data-day="${r.date}" data-k="${k}" value="${r[k] || ''}" placeholder="0">`;
  v.innerHTML = `
  <div class="row"><label>Mois<input type="month" id="mo" value="${month}"></label>
    <button class="btn" id="sync">🔄 Synchroniser</button>
    <span class="mute" id="st">${shop().lastSyncAt ? 'Dernière synchro : ' + new Date(shop().lastSyncAt).toLocaleString('fr-FR') : shop().isDemo ? 'Données de démonstration' : 'Jamais synchronisé'}</span></div>
  ${shop().lastSyncError ? `<div class="err">⚠ ${esc(shop().lastSyncError)}</div>` : ''}
  <div class="card"><h2>Récap ${month}</h2><div class="recap">
    <div class="r3">${box('ADS', money(m.ads, 2), 'red')}${box('PRODUIT', money(m.produit, 2), 'red')}${box('VENTE', money(m.vente, 2), 'green')}</div>
    ${big('MARGE BRUT', m.margeBrute, m.pctMargeBrute)}
    ${big('MARGE NET', m.margeNette, m.pctMargeNette)}
    <div class="r2">${box('TVA', money(m.tva, 2))}${box('IMPÔT', money(m.impot, 2))}</div>
    <div class="r4">${box('TAUX IS', set.taxRate + '%')}${box('TAUX TVA', set.vatRate + '%')}${box('TVA COLLECTÉE', money(m.tvaCollectee, 2))}${box('TVA DÉDUCTIBLE', money(m.tvaDeductible, 2))}</div>
    <div class="r4">${box('COÛT PUB', pct(m.pctPub))}${box('COÛT PROD', pct(m.pctProduit))}${box('COÛT APP/OUTILS', pct(m.pctFixes))}${box('FRAIS PAIEMENT', pct(m.pctFees))}</div>
    <div class="r4">${box('MARGE BRUT', pct(m.pctMargeBrute))}${box('COÛT TVA', pct(m.pctTva))}${box('COÛT IS', pct(m.pctImpot))}${box('MARGE NET', pct(m.pctMargeNette))}</div>
    <div class="r4">${box('R-ROI (vente / pub)', xr(m.rRoi))}${box('C-ROI (cash / pub)', xr(m.cRoi))}${box('ROI seuil', xr(m.breakEvenRoi))}${box('CPA · Panier moyen', money(m.cpa, 2) + ' · ' + money(m.aov, 2))}</div>
  </div>
  <p class="mute">VENTE = total TTC payé par les clients (remboursements déduits, annulées exclues). Marge brut = Vente − Ads − Produit − charges fixes − frais de paiement. Marge net = marge brut − TVA − impôt.${m.produit === 0 && m.orders ? ' <b class="bad">Aucun coût produit : renseigne-les dans « Coûts produits ».</b>' : ''}</p></div>

  <div class="card"><h2>Suivi quotidien</h2><div class="scroll"><table class="daily"><thead><tr>
    <th>Date</th><th>Adspend</th><th>Impressions</th><th>CPM</th><th>Clics</th><th>CTR</th><th>CPC</th><th>Sales #</th><th>Sales</th><th>Cash collected</th><th>CPA</th><th>P/L</th><th>R-ROI</th><th>C-ROI</th><th>Notes</th></tr></thead><tbody>
    ${[T, ...d].map((r) => `<tr class="${r.date === 'Total' ? 'total' : ''}"><td>${r.date === 'Total' ? 'Total' : new Date(r.date).toLocaleDateString('fr-FR', { timeZone: 'UTC' })}</td>
    <td>${cell(r, 'adspend', true)}</td><td>${cell(r, 'impressions')}</td><td>${money(r.cpm, 2)}</td><td>${cell(r, 'clicks')}</td><td>${pct(r.ctr)}</td><td>${money(r.cpc, 2)}</td>
    <td>${r.sales}</td><td>${r.salesAmount ? money(r.salesAmount, 2) : '–'}</td><td>${r.cash ? money(r.cash, 2) : '–'}</td><td>${money(r.cpa, 2)}</td>
    <td class="${cls(r.pl)}">${money(r.pl, 2)}</td><td>${xr(r.rRoi)}</td><td>${xr(r.cRoi)}</td>
    <td>${r.date === 'Total' ? '' : `<input class="note" data-day="${r.date}" data-k="note" value="${esc(r.note)}" placeholder="…">`}</td></tr>`).join('')}</tbody></table></div>
    <p class="mute">Adspend / impressions / clics : automatiques si Google Ads est connecté ; sinon saisis-les (cases éditables). Cash collected = encaissé − remboursé (Shopify). P/L = cash collected − adspend. R-ROI = sales / adspend, C-ROI = cash / adspend.</p></div>

  <div class="card"><h2>Historique</h2><div class="row"><label>Période<select id="rg">${[3, 6, 12].map((n) => `<option value="${n}" ${state.range === n ? 'selected' : ''}>${n} derniers mois</option>`).join('')}</select></label></div>
    <div class="scroll"><table><thead><tr><th>Mois</th><th>Cmd</th><th>Vente</th><th>Ads</th><th>Produit</th><th>Charges fixes</th><th>Marge brut</th><th>TVA</th><th>Impôt</th><th>Marge net</th><th>Net %</th><th>R-ROI</th></tr></thead><tbody>
    ${[...hist.months, hist.total].map((x) => `<tr class="${x.month === 'Total' ? 'total' : ''}"><td>${x.month}</td><td>${x.orders}</td><td>${money(x.vente)}</td><td>${money(x.ads)}</td><td>${money(x.produit)}</td><td>${money(x.fixes)}</td><td class="${cls(x.margeBrute)}">${money(x.margeBrute)}</td><td>${money(x.tva)}</td><td>${money(x.impot)}</td><td class="${cls(x.margeNette)}">${money(x.margeNette)}</td><td>${pct(x.pctMargeNette)}</td><td>${xr(x.rRoi)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  $('#mo').onchange = (e) => { if (e.target.value) { state.month = e.target.value; dashboard(v); } };
  $('#rg').onchange = (e) => { state.range = Number(e.target.value); dashboard(v); };
  v.querySelectorAll('[data-day]').forEach((i) => i.onchange = async () => {
    const body = i.dataset.k === 'note' ? { note: i.value }
      : Object.fromEntries([...v.querySelectorAll(`[data-day="${i.dataset.day}"][data-k]:not(.note)`)].map((x) => [x.dataset.k, x.value || 0]));
    try { await api(`/shops/${state.shopId}/daily/${i.dataset.day}`, 'PUT', body); dashboard(v); } catch (e) { alert(e.message); }
  });
  $('#sync').onclick = async (e) => {
    e.target.disabled = true; $('#st').textContent = 'Synchronisation…';
    try { const x = await api(`/shops/${state.shopId}/sync`, 'POST', {}); state.shops = await api('/shops'); if (x.errors.length) alert(x.errors.join('\n')); } catch (er) { alert(er.message); }
    dashboard(v);
  };
}

const CATS = { tools: 'Outils', apps: 'Applications', other: 'Autres charges fixes', ads: 'Publicité hors Google Ads (mensuel)', vat: 'TVA déductible' };
async function depenses(v) {
  const list = await api(`/shops/${state.shopId}/expenses`);
  const cm = new Date().toISOString().slice(0, 7);
  v.innerHTML = `<div class="card"><h2>Ajouter une charge</h2>
    <p class="mute">Pub Google Ads : automatique. Ici : tes charges fixes (outils, applications), la pub hors Google (Meta, TikTok…) et la TVA déductible du mois.</p>
    <form class="row" id="ef"><label>Catégorie<select name="category">${Object.entries(CATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <label>Libellé<input name="label" placeholder="Klaviyo, Wetrack…" required></label>
    <label>Montant<input name="amount" type="number" step="0.01" min="0" required></label>
    <label>À partir du mois<input type="month" name="month" value="${cm}" required></label>
    <label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="recurring" checked> chaque mois</label>
    <button class="btn">Ajouter</button></form><div class="err" id="ee"></div></div>
    ${Object.entries(CATS).map(([k, l]) => { const rows = list.filter((e) => e.category === k); if (!rows.length) return '';
      return `<div class="card scroll"><h2>${l} <span class="mute">· ${money(rows.reduce((t, e) => t + e.amount, 0), 2)}</span></h2><table><tbody>
      ${rows.map((e) => `<tr><td style="text-align:left">${esc(e.label)}</td><td class="mute">${e.recurring ? 'chaque mois depuis ' + e.month : e.month}</td><td>${money(e.amount, 2)}</td><td><button class="btn sec" data-d="${e.id}">✕</button></td></tr>`).join('')}</tbody></table></div>`; }).join('')}`;
  $('#ef').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/shops/${state.shopId}/expenses`, 'POST', { month: f.month.value, category: f.category.value, label: f.label.value, amount: f.amount.value, recurring: f.recurring.checked }); depenses(v); }
    catch (er) { $('#ee').textContent = er.message; }
  };
  v.querySelectorAll('[data-d]').forEach((b) => b.onclick = async () => { await api(`/shops/${state.shopId}/expenses/${b.dataset.d}`, 'DELETE'); depenses(v); });
}

async function produits(v) {
  const list = await api(`/shops/${state.shopId}/products`);
  v.innerHTML = `<div class="card"><h2>Coût d'achat par produit (SKU)</h2>
    <p class="mute">Le coût est récupéré automatiquement depuis le champ « Coût par article » de Shopify. Si absent, indique-le ici (la valeur saisie a priorité). Sans coût, le % de coût par défaut des Réglages s'applique.</p>
    <div class="scroll"><table><thead><tr><th>SKU</th><th>Produit</th><th>Prix vente</th><th>Coût Shopify</th><th>Coût manuel</th><th>Vendus</th></tr></thead><tbody>
    ${list.map((p) => `<tr><td>${esc(p.sku)}</td><td style="text-align:left">${esc(p.title)}</td><td>${money(p.price, 2)}</td><td>${p.shopifyCost ? money(p.shopifyCost, 2) : '<span class="bad">manquant</span>'}</td>
      <td><input type="number" step="0.01" min="0" style="width:90px" data-sku="${esc(p.sku)}" value="${p.overrideCost ?? ''}" placeholder="auto"></td><td>${p.sold}</td></tr>`).join('') || '<tr><td colspan=6 class="mute">Synchronise ta boutique pour voir les produits vendus</td></tr>'}</tbody></table></div></div>`;
  v.querySelectorAll('[data-sku]').forEach((i) => i.onchange = async () => {
    try { await api(`/shops/${state.shopId}/products/${encodeURIComponent(i.dataset.sku)}`, 'PUT', { cost: i.value === '' ? null : i.value }); } catch (e) { alert(e.message); }
  });
}

function connexions(v) {
  const s = shop();
  v.innerHTML = `<div class="card"><h2>Shopify ${s.shopifyConnected ? '<span class="pill good">connecté</span>' : ''}</h2>
    <ol class="mute"><li>Shopify admin → Paramètres → Applications → <i>Développer des applications</i> → Créer une application</li>
    <li>Droits Admin API : <code>read_orders</code> (+ <code>read_all_orders</code> pour &gt; 60 jours), <code>read_products</code>, <code>read_inventory</code></li>
    <li>Installer, puis copier le <i>jeton d'accès Admin API</i> (shpat_…)</li></ol>
    <form class="row" id="sf"><label>Domaine<input name="d" placeholder="ma-boutique.myshopify.com" value="${esc(s.shopifyDomain || '')}"></label>
    <label>Jeton Admin API<input name="t" type="password" autocomplete="off" placeholder="${s.shopifyConnected ? '•••• enregistré' : 'shpat_…'}"></label>
    <button class="btn">Enregistrer & synchroniser</button>${s.shopifyConnected ? '<button type="button" class="btn sec" id="sd">Déconnecter</button>' : ''}</form></div>
    <div class="card"><h2>Google Ads ${s.gadsConnected ? '<span class="pill good">connecté</span>' : ''}</h2>
    ${state.me.googleConfigured ? '' : '<p class="err">Le serveur n\'a pas GOOGLE_CLIENT_ID / SECRET / DEVELOPER_TOKEN configurés (voir README).</p>'}
    <form class="row" id="gf"><label>ID client Google Ads (10 chiffres)<input name="c" placeholder="123-456-7890" value="${esc(s.gadsCustomerId || '')}"></label>
    <label>ID compte manager (optionnel)<input name="l" value="${esc(s.gadsLoginCustomerId || '')}"></label><button class="btn sec">Enregistrer</button></form>
    <div class="row"><a href="/api/shops/${s.id}/google/connect"><button class="btn" ${state.me.googleConfigured && s.gadsCustomerId ? '' : 'disabled'}>${s.gadsConnected ? 'Reconnecter' : 'Se connecter à'} Google</button></a>
    ${s.gadsConnected ? '<button class="btn sec" id="gd">Déconnecter</button>' : ''}</div>
    <p class="mute">Les dépenses quotidiennes sont importées en lecture seule. Enregistre d'abord l'ID client, puis connecte Google.</p></div>`;
  const patch = async (b) => { state.shops = state.shops.map((x) => x.id === s.id ? { ...x } : x); await api(`/shops/${s.id}`, 'PATCH', b); state.shops = await api('/shops'); };
  $('#sf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await patch({ shopifyDomain: f.d.value, ...(f.t.value ? { shopifyToken: f.t.value } : {}) });
      const x = await api(`/shops/${s.id}/sync`, 'POST', { days: 180 }); state.shops = await api('/shops');
      if (x.errors.length) alert(x.errors.join('\n')); else state.tab = 'dashboard'; render(); } catch (er) { alert(er.message); }
  };
  $('#gf').onsubmit = async (e) => { e.preventDefault(); try { await patch({ gadsCustomerId: e.target.c.value, gadsLoginCustomerId: e.target.l.value }); render(); } catch (er) { alert(er.message); } };
  $('#sd')?.addEventListener('click', async () => { await patch({ disconnectShopify: true }); render(); });
  $('#gd')?.addEventListener('click', async () => { await patch({ disconnectGoogle: true }); render(); });
}

function reglages(v) {
  const s = shop();
  v.innerHTML = `<div class="card"><h2>Hypothèses de calcul</h2><form id="rf">
    <div class="row"><label>Nom<input name="name" value="${esc(s.name)}"></label></div>
    <div class="row"><label>Frais de paiement (%)<input name="feePct" type="number" step="0.01" min="0" value="${s.feePct}"></label>
    <label>Frais fixes / commande<input name="feeFixed" type="number" step="0.01" min="0" value="${s.feeFixed}"></label>
    <label>Livraison / commande (ajoutée au produit)<input name="shippingCost" type="number" step="0.01" min="0" value="${s.shippingCost}"></label>
    <label>Taux TVA (%)<input name="vatRate" type="number" step="0.1" min="0" max="100" value="${s.vatRate}"></label>
    <label>Taux IS (%)<input name="taxRate" type="number" step="0.1" min="0" max="100" value="${s.taxRate}"></label>
    <label>Coût produit par défaut (% du prix)<input name="defaultCogsPct" type="number" step="0.1" min="0" max="100" value="${s.defaultCogsPct}"></label></div>
    <button class="btn">Enregistrer</button></form></div>
    <div class="card"><button class="btn danger" id="del">Supprimer cette boutique</button></div>`;
  $('#rf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/shops/${s.id}`, 'PATCH', { name: f.name.value, feePct: f.feePct.value, feeFixed: f.feeFixed.value, shippingCost: f.shippingCost.value, defaultCogsPct: f.defaultCogsPct.value, vatRate: f.vatRate.value, taxRate: f.taxRate.value });
      state.shops = await api('/shops'); state.tab = 'dashboard'; render(); } catch (er) { alert(er.message); }
  };
  $('#del').onclick = async () => { if (confirm('Supprimer définitivement cette boutique et ses données ?')) { await api(`/shops/${s.id}`, 'DELETE'); boot(); } };
}

boot();
