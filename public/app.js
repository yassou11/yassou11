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
const money = (n, d = 0) => n == null ? '–' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: shop()?.currency || 'EUR', maximumFractionDigits: d }).format(n);
const pct = (n) => n == null ? '–' : n.toFixed(1).replace('.', ',') + ' %';
const cls = (n) => n > 0 ? 'good' : n < 0 ? 'bad' : '';

async function boot() {
  try { state.me = await api('/me'); } catch { return renderLogin(); }
  state.shops = await api('/shops');
  if (!state.shops.find((s) => s.id === state.shopId)) state.shopId = state.shops[0]?.id ?? null;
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
    <select id="sel">${state.shops.map((s) => `<option value="${s.id}" ${s.id === state.shopId ? 'selected' : ''}>${esc(s.name)}${s.isDemo ? ' (démo)' : ''}</option>`).join('')}</select>
    <button class="btn sec" id="add">+ Boutique</button><button class="btn sec" id="demo">Boutique démo</button>
    <span style="flex:1"></span><span class="mute">${esc(state.me.email)}</span><button class="btn sec" id="out">Déconnexion</button></header>
    <main>${shop() ? `<nav>${tabs.map(([k, l]) => `<button data-t="${k}" class="${state.tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav><div id="view"></div>`
      : '<div class="card">Crée ta première boutique avec « + Boutique », ou teste avec « Boutique démo ».</div>'}</main>`;
  $('#sel').onchange = (e) => { state.shopId = Number(e.target.value); render(); };
  $('#out').onclick = async () => { await api('/logout', 'POST', {}); renderLogin(); };
  $('#add').onclick = async () => { const name = prompt('Nom de la boutique ?'); if (name) { const r = await api('/shops', 'POST', { name }); state.shopId = r.id; state.tab = 'connexions'; boot(); } };
  $('#demo').onclick = async () => { const r = await api('/shops', 'POST', { name: 'Boutique démo', demo: true }); state.shopId = r.id; state.tab = 'dashboard'; boot(); };
  document.querySelectorAll('nav button').forEach((b) => b.onclick = () => { state.tab = b.dataset.t; render(); });
  if (shop()) ({ dashboard, depenses, produits, connexions, reglages })[state.tab]($('#view'));
}

async function dashboard(v) {
  const now = new Date(); const from = new Date(now.getFullYear(), now.getMonth() - state.range + 1, 1);
  const f = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}`;
  const r = await api(`/shops/${state.shopId}/report?from=${f}`);
  const t = r.total, cur = r.months[0];
  const max = Math.max(1, ...r.months.map((m) => Math.abs(m.profit)));
  v.innerHTML = `
  <div class="row"><label>Période<select id="rg">${[3, 6, 12].map((n) => `<option value="${n}" ${state.range === n ? 'selected' : ''}>${n} derniers mois</option>`).join('')}</select></label>
    <button class="btn" id="sync">🔄 Synchroniser</button>
    <span class="mute" id="st">${shop().lastSyncAt ? 'Dernière synchro : ' + new Date(shop().lastSyncAt).toLocaleString('fr-FR') : shop().isDemo ? 'Données de démonstration' : 'Jamais synchronisé'}</span></div>
  ${shop().lastSyncError ? `<div class="err">⚠ ${esc(shop().lastSyncError)}</div>` : ''}
  <div class="kpis">
    <div class="kpi"><small>Profit net (période)</small><b class="${cls(t.profit)}">${money(t.profit)}</b></div>
    <div class="kpi"><small>Chiffre d'affaires HT</small><b>${money(t.revenue)}</b></div>
    <div class="kpi"><small>Dépenses pub</small><b>${money(t.ads)}</b></div>
    <div class="kpi"><small>Marge nette</small><b class="${cls(t.margin)}">${pct(t.margin)}</b></div>
    <div class="kpi"><small>ROAS (seuil de rentabilité ${t.breakEvenRoas ?? '–'})</small><b class="${t.roas != null && t.breakEvenRoas != null ? (t.roas >= t.breakEvenRoas ? 'good' : 'bad') : ''}">${t.roas ?? '–'}</b></div>
    <div class="kpi"><small>Panier moyen · CPA</small><b>${money(t.aov, 2)} · ${money(t.cpa, 2)}</b></div></div>
  <div class="card"><h2>Profit net par mois</h2><div class="bars">${[...r.months].reverse().map((m) => `
    <div class="bar ${m.profit < 0 ? 'neg' : ''}" title="${m.month}: ${money(m.profit)}"><span>${money(m.profit)}</span>
    <i style="height:${Math.abs(m.profit) / max * 110}px;background:var(--${m.profit < 0 ? 'bad' : 'good'})"></i><span>${m.month}</span></div>`).join('')}</div></div>
  <div class="card"><h2>Détail mensuel</h2><div class="scroll"><table><thead><tr>
    <th>Mois</th><th>Cmd</th><th>CA HT</th><th>Coût produits</th><th>Frais paiement</th><th>Livraison</th><th>Pub Google</th><th>Pub manuelle</th><th>Autres</th><th>Profit</th><th>Marge</th><th>ROAS</th><th>ROAS seuil</th></tr></thead><tbody>
    ${[...r.months, r.total].map((m) => `<tr class="${m.month === 'Total' ? 'total' : ''}"><td>${m.month}</td><td>${m.orders}</td><td>${money(m.revenue)}</td><td>${money(m.cogs)}</td><td>${money(m.fees)}</td><td>${money(m.shipping)}</td><td>${money(m.adsGoogle)}</td><td>${money(m.adsManual)}</td><td>${money(m.other)}</td><td class="${cls(m.profit)}">${money(m.profit)}</td><td>${pct(m.margin)}</td><td>${m.roas ?? '–'}</td><td>${m.breakEvenRoas ?? '–'}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="mute">Profit = CA HT − coût produits − frais de paiement − livraison − pub − autres charges. Commandes annulées exclues, remboursements déduits.${cur && cur.cogs === 0 && cur.orders ? ' <b class="bad">Aucun coût produit détecté : renseigne-les dans « Coûts produits » ou « Réglages ».</b>' : ''}</p></div>`;
  $('#rg').onchange = (e) => { state.range = Number(e.target.value); dashboard(v); };
  $('#sync').onclick = async (e) => {
    e.target.disabled = true; $('#st').textContent = 'Synchronisation…';
    try { const x = await api(`/shops/${state.shopId}/sync`, 'POST', {}); state.shops = await api('/shops'); if (x.errors.length) alert(x.errors.join('\n')); } catch (er) { alert(er.message); }
    dashboard(v);
  };
}

async function depenses(v) {
  const list = await api(`/shops/${state.shopId}/expenses`);
  const cm = new Date().toISOString().slice(0, 7);
  v.innerHTML = `<div class="card"><h2>Ajouter une dépense du mois</h2>
    <p class="mute">Pub Google Ads : récupérée automatiquement si tu connectes ton compte. Ici : Meta, TikTok, abonnements, outils, salaires…</p>
    <form class="row" id="ef"><label>Mois<input type="month" name="month" value="${cm}" required></label>
    <label>Type<select name="category"><option value="ads">Publicité (hors Google Ads sync)</option><option value="other">Autre charge</option></select></label>
    <label>Libellé<input name="label" placeholder="Meta Ads, Klaviyo…" required></label>
    <label>Montant<input name="amount" type="number" step="0.01" min="0" required></label><button class="btn">Ajouter</button></form>
    <div class="err" id="ee"></div></div>
    <div class="card scroll"><table><thead><tr><th>Mois</th><th>Type</th><th>Libellé</th><th>Montant</th><th></th></tr></thead><tbody>
    ${list.map((e) => `<tr><td>${e.month}</td><td>${e.category === 'ads' ? 'Pub' : 'Autre'}</td><td style="text-align:left">${esc(e.label)}</td><td>${money(e.amount, 2)}</td><td><button class="btn sec" data-d="${e.id}">✕</button></td></tr>`).join('') || '<tr><td colspan=5 class="mute">Aucune dépense</td></tr>'}</tbody></table></div>`;
  $('#ef').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/shops/${state.shopId}/expenses`, 'POST', { month: f.month.value, category: f.category.value, label: f.label.value, amount: f.amount.value }); depenses(v); }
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
    <label>Coût livraison / commande<input name="shippingCost" type="number" step="0.01" min="0" value="${s.shippingCost}"></label>
    <label>Coût produit par défaut (% du prix)<input name="defaultCogsPct" type="number" step="0.1" min="0" max="100" value="${s.defaultCogsPct}"></label></div>
    <button class="btn">Enregistrer</button></form></div>
    <div class="card"><button class="btn danger" id="del">Supprimer cette boutique</button></div>`;
  $('#rf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/shops/${s.id}`, 'PATCH', { name: f.name.value, feePct: f.feePct.value, feeFixed: f.feeFixed.value, shippingCost: f.shippingCost.value, defaultCogsPct: f.defaultCogsPct.value });
      state.shops = await api('/shops'); state.tab = 'dashboard'; render(); } catch (er) { alert(er.message); }
  };
  $('#del').onclick = async () => { if (confirm('Supprimer définitivement cette boutique et ses données ?')) { await api(`/shops/${s.id}`, 'DELETE'); boot(); } };
}

boot();
