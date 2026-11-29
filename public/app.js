/* Shop Profit — interface */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { me: null, shops: [], shopId: null, view: 'overview', range: null };

/* ---------- dates (locales, format YYYY-MM-DD) ---------- */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const sameDay = (a, b) => !!a && !!b && a.getTime() === b.getTime();
const fmtD = (d, y) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}) });
const PRESETS = {
  "Aujourd'hui": () => [today(), today()],
  'Hier': () => [addD(today(), -1), addD(today(), -1)],
  '7 derniers jours': () => [addD(today(), -6), today()],
  '30 derniers jours': () => [addD(today(), -29), today()],
  'Ce mois-ci': () => [new Date(today().getFullYear(), today().getMonth(), 1), today()],
  'Mois dernier': () => [new Date(today().getFullYear(), today().getMonth() - 1, 1), new Date(today().getFullYear(), today().getMonth(), 0)],
  '3 derniers mois': () => [new Date(today().getFullYear(), today().getMonth() - 2, 1), today()],
  'Personnalisé': null,
};
function loadRange() {
  try { const r = JSON.parse(localStorage.getItem('sp-range')); if (r?.from && r?.to) return r; } catch { /* ignoré */ }
  const [s, e] = PRESETS['Ce mois-ci'](); return { from: iso(s), to: iso(e), preset: 'Ce mois-ci' };
}
const saveRange = () => { try { localStorage.setItem('sp-range', JSON.stringify(state.range)); } catch { /* ignoré */ } };

/* ---------- API + formats ---------- */
async function api(path, method = 'GET', body) {
  // Toute écriture (POST/PUT/PATCH/DELETE) part en JSON, même sans corps : le serveur refuse le reste (protection CSRF)
  const write = method !== 'GET';
  const r = await fetch('/api' + path, { method, headers: write ? { 'Content-Type': 'application/json' } : {}, body: write ? JSON.stringify(body ?? {}) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Erreur ' + r.status);
  return j;
}
const shop = () => state.shops.find((s) => s.id === state.shopId);
const money = (n, d = 0) => n == null ? '–' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: (shop() || state.shops[0])?.currency || 'EUR', maximumFractionDigits: d }).format(n);
const pct = (n) => n == null ? '–' : n.toFixed(2).replace('.', ',') + ' %';
const xr = (n) => n == null ? '–' : n.toFixed(2).replace('.', ',') + 'x';
const num2 = (n) => n == null ? '–' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);
const cls = (n) => n > 0 ? 'pos' : n < 0 ? 'neg' : '';
const fmtId = (id) => String(id).replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3');
const q = () => `from=${state.range.from}&to=${state.range.to}`;

function delta(c, p, costLike) {
  if (!p) return '<span class="chip n">pas de période préc.</span>';
  const x = (c - p) / Math.abs(p) * 100, up = x >= 0;
  if (Math.abs(x) < 0.5) return '<span class="chip n">= stable vs préc.</span>';
  return `<span class="chip ${(costLike ? !up : up) ? 'g' : 'b'}">${up ? '▲' : '▼'} ${Math.abs(x).toFixed(0)} % vs préc.</span>`;
}

/* ---------- démarrage ---------- */
async function boot() {
  try { state.me = await api('/me'); } catch { return renderLogin(); }
  state.shops = await api('/shops');
  state.range = state.range || loadRange();
  if (!(state.shopId === 'all' && state.shops.length > 1) && !state.shops.find((s) => s.id === state.shopId)) state.shopId = state.shops[0]?.id ?? null;
  if (location.hash === '#connexions') { state.view = 'connections'; history.replaceState(null, '', '/'); }
  render();
}

function renderLogin(msg = '') {
  $('#app').innerHTML = `<form class="login" id="f"><div class="logo"><i>◈</i> Shop Profit</div>
    <div class="card"><h3 style="font-size:17px">Connexion</h3><p class="sub">Suis la rentabilité réelle de tes boutiques.</p>
    <div class="frow"><label class="f" style="flex:1">Email<input name="email" type="email" required autocomplete="email"></label></div>
    <div class="frow"><label class="f" style="flex:1">Mot de passe (8 caractères minimum)<input name="password" type="password" required minlength="8" autocomplete="current-password"></label></div>
    <div class="err">${esc(msg)}</div>
    <div class="row-actions"><button class="btn pri" data-m="login">Se connecter</button><button class="btn" data-m="signup">Créer un compte</button></div></div></form>`;
  $('#f').onsubmit = (e) => e.preventDefault();
  $$('#f button').forEach((b) => b.onclick = async () => {
    const f = $('#f'); if (!f.reportValidity()) return;
    try { await api('/' + b.dataset.m, 'POST', { email: f.email.value, password: f.password.value }); boot(); }
    catch (e) { renderLogin(e.message); }
  });
}

const NAV = [['overview', '▦', "Vue d'ensemble"], ['daily', '▤', 'Suivi quotidien'], ['weeks', '◫', 'Semaines'], ['expenses', '€', 'Dépenses'], ['products', '◧', 'Produits'], ['connections', '⇄', 'Connexions'], ['settings', '⚙', 'Réglages']];
const TITLES = Object.fromEntries(NAV.map(([k, , l]) => [k, l]));
const RANGE_VIEWS = ['overview', 'daily'];

function render() {
  const all = state.shopId === 'all';
  const nav = all ? NAV.slice(0, 1) : NAV;
  $('#app').innerHTML = `<div class="app"><aside class="side">
    <div class="logo"><i>◈</i> Shop Profit</div>
    <div><div class="shopsw"><div class="av">${esc((all ? '★' : shop()?.name || '?')[0].toUpperCase())}</div>
      <select id="sel" aria-label="Boutique">${state.shops.length > 1 ? `<option value="all" ${all ? 'selected' : ''}>★ Toutes les boutiques</option>` : ''}
      ${state.shops.map((s) => `<option value="${s.id}" ${s.id === state.shopId ? 'selected' : ''}>${esc(s.name)}${s.isDemo ? ' (démo)' : ''}</option>`).join('')}</select></div>
      <div class="sidelinks"><button id="add">+ Boutique</button><button id="demo">Essayer la démo</button></div></div>
    ${state.shops.length ? `<nav class="menu">${nav.map(([k, ic, l]) => `<a href="#" data-v="${k}" class="${state.view === k || (all && k === 'overview') ? 'on' : ''}"><span class="ic">${ic}</span>${l}</a>`).join('')}</nav>` : ''}
    <div class="foot">${esc(state.me.email)} · <a href="#" class="lnk" id="out">Déconnexion</a><br><span class="mut">version ${esc(state.me.version || 'ancienne')}</span></div></aside>
    <main>${state.shops.length ? `<div class="top"><h1>${all ? 'Toutes les boutiques' : TITLES[state.view]}</h1><span class="sp"></span>
      <span class="mut" id="syncMsg" style="font-size:12.5px">${!all && shop()?.lastSyncAt ? 'Synchro : ' + new Date(shop().lastSyncAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>
      <button class="btn" id="syncBtn" style="${all || RANGE_VIEWS.includes(state.view) ? '' : 'display:none'}">🔄 Synchroniser</button>
      <div class="dr" id="drWrap" style="${all || RANGE_VIEWS.includes(state.view) ? '' : 'display:none'}">
        <button class="btn drbtn" id="drBtn"><span>📅 <b id="drLabel"></b></span><span class="mut" id="drDays"></span></button>
        <div class="pop" id="pop"><div class="body"><div class="presets" id="presets"></div><div class="cals" id="cals"></div></div>
          <div class="popfoot"><div class="lbl" id="popLbl"></div><button class="btn ghost" id="popCancel">Annuler</button><button class="btn pri" id="popApply">Appliquer</button></div></div></div></div>
      <div id="view"></div>` : '<div id="view"></div>'}</main></div>`;
  $('#sel').onchange = (e) => { state.shopId = e.target.value === 'all' ? 'all' : Number(e.target.value); if (state.shopId === 'all') state.view = 'overview'; render(); };
  $('#add').onclick = async () => {
    const name = prompt('Nom de la boutique ?'); if (!name) return;
    const r = await api('/shops', 'POST', { name }); state.shops = await api('/shops'); state.shopId = r.id; state.view = 'connections'; render();
  };
  $('#demo').onclick = async () => { const r = await api('/shops', 'POST', { name: 'Boutique démo', demo: true }); state.shops = await api('/shops'); state.shopId = r.id; state.view = 'overview'; render(); };
  $('#out').onclick = async (e) => { e.preventDefault(); await api('/logout', 'POST', {}); renderLogin(); };
  $$('nav.menu a').forEach((a) => a.onclick = (e) => { e.preventDefault(); state.view = a.dataset.v; render(); });
  if (!state.shops.length) return firstRun($('#view'));
  mountPicker(); renderView();
  const sb = $('#syncBtn');
  if (sb) sb.onclick = async () => {
    const targets = (state.shopId === 'all' ? state.shops : [shop()]).filter((x) => x && !x.isDemo && (x.shopifyConnected || x.gadsConnected));
    if (!targets.length) { $('#syncMsg').textContent = 'Rien à synchroniser : connecte Shopify ou Google Ads (Connexions).'; return; }
    sb.disabled = true; sb.textContent = 'Synchronisation…';
    const errors = [];
    for (const t of targets) { try { const r = await api(`/shops/${t.id}/sync`, 'POST', { days: 45 }); errors.push(...r.errors); } catch (e) { errors.push(e.message); } }
    state.shops = await api('/shops'); sb.disabled = false; sb.textContent = '🔄 Synchroniser';
    await renderView();
    const m = $('#syncMsg'); if (m) m.innerHTML = errors.length ? `<span class="neg">${esc(errors.join(' · '))}</span>` : 'Synchro : à l\'instant ✓';
  };
}

function updateSyncMsg() {
  const m = $('#syncMsg'), s = shop();
  if (!m || state.shopId === 'all' || !s?.lastSyncAt) return;
  const min = Math.floor((Date.now() - Date.parse(s.lastSyncAt)) / 60000);
  m.textContent = min < 1 ? 'Synchro : à l\'instant' : min < 60 ? `Synchro : il y a ${min} min` : 'Synchro : ' + new Date(s.lastSyncAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

async function renderView(silent) {
  const v = $('#view'); if (!v) return;
  updateRangeLabel(); updateSyncMsg();
  if (!silent) v.innerHTML = '<p class="mut">Chargement…</p>';
  try { await VIEWS[state.shopId === 'all' ? 'all' : state.view](v); }
  catch (e) { v.innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
}

/* ---------- calendrier à plage de jours ---------- */
const pk = { sel: { s: null, e: null }, pick: null, hover: null, view: null, preset: null };
function updateRangeLabel() {
  if (!$('#drLabel')) return;
  const s = parseISO(state.range.from), e = parseISO(state.range.to), n = Math.round((e - s) / 864e5) + 1;
  $('#drLabel').textContent = sameDay(s, e) ? fmtD(s, true) : `${fmtD(s)} – ${fmtD(e, true)}`;
  $('#drDays').textContent = `${n} jour${n > 1 ? 's' : ''} ⌄`;
}
const pkRange = () => { const a = pk.sel.s, b = pk.pick && pk.hover ? pk.hover : pk.sel.e; return a && b ? (a <= b ? [a, b] : [b, a]) : [a, a]; };
function monthHTML(y, m) {
  const first = new Date(y, m, 1), off = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), t = today();
  let h = `<div class="cal m"><h4>${first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</h4><div class="grid">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => `<div class="dow">${x}</div>`).join('')}`;
  for (let i = 0; i < off; i++) h += '<div></div>';
  for (let d = 1; d <= n; d++) { const dt = new Date(y, m, d); h += `<button type="button" class="d${sameDay(dt, t) ? ' today' : ''}" ${dt > t ? 'disabled' : ''} data-t="${dt.getTime()}"><span>${d}</span></button>`; }
  return h + '</div></div>';
}
function pkDraw() {
  const r = new Date(pk.view.getFullYear(), pk.view.getMonth() + 1, 1), canNext = new Date(r.getFullYear(), r.getMonth() + 1, 1) <= today();
  $('#cals').innerHTML = `<button type="button" class="nav l" id="pv">‹</button><button type="button" class="nav r" id="nx" ${canNext ? '' : 'disabled'}>›</button>` + monthHTML(pk.view.getFullYear(), pk.view.getMonth()) + monthHTML(r.getFullYear(), r.getMonth());
  $('#pv').onclick = () => { pk.view = new Date(pk.view.getFullYear(), pk.view.getMonth() - 1, 1); pkDraw(); };
  $('#nx').onclick = () => { if (canNext) { pk.view = new Date(pk.view.getFullYear(), pk.view.getMonth() + 1, 1); pkDraw(); } };
  $$('#cals .d:not(:disabled)').forEach((b) => {
    const t = new Date(+b.dataset.t);
    b.onclick = () => {
      pk.preset = 'Personnalisé';
      if (!pk.pick) { pk.pick = t; pk.sel = { s: t, e: null }; pk.hover = null; }
      else { const a = pk.pick <= t ? pk.pick : t, z = pk.pick <= t ? t : pk.pick; pk.sel = { s: a, e: z }; pk.pick = null; pk.hover = null; }
      pkAll();
    };
    b.onmouseenter = () => { if (pk.pick) { pk.hover = t; pkPaint(); } };
  });
  pkPaint();
}
function pkPaint() {
  const [rs, re] = pkRange();
  $$('#cals .d').forEach((b) => { const dt = new Date(+b.dataset.t);
    b.classList.toggle('in', !!(rs && re && dt >= rs && dt <= re)); b.classList.toggle('start', sameDay(dt, rs)); b.classList.toggle('end', sameDay(dt, re)); });
  const n = rs && re ? Math.round((re - rs) / 864e5) + 1 : 1;
  $('#popLbl').innerHTML = pk.pick && !pk.hover
    ? `<b>${fmtD(pk.pick, true)}</b> · 1 jour <span class="mut">— clique un 2e jour pour une période, ou « Appliquer » pour ce seul jour</span>`
    : `<b>${fmtD(rs, true)}</b> → <b>${fmtD(re || rs, true)}</b> · ${n} jour${n > 1 ? 's' : ''}`;
  $('#popApply').disabled = !pk.sel.s;      // un seul jour choisi = période d'un jour : « Appliquer » reste possible
}
function pkPresets() {
  $('#presets').innerHTML = Object.keys(PRESETS).map((k) => `<button type="button" class="${k === pk.preset ? 'on' : ''}">${k}</button>`).join('');
  $$('#presets button').forEach((b) => b.onclick = () => {
    const f = PRESETS[b.textContent]; pk.preset = b.textContent; pk.pick = null; pk.hover = null;
    if (f) { const [s, e] = f(); pk.sel = { s, e }; pk.view = new Date(e.getFullYear(), e.getMonth() - 1, 1); } else pk.sel = { s: null, e: null };
    pkAll();
  });
}
const pkAll = () => { pkPresets(); pkDraw(); };
function mountPicker() {
  const btn = $('#drBtn'); if (!btn) return;
  btn.onclick = (e) => {
    e.stopPropagation(); const pop = $('#pop');
    if (pop.classList.toggle('open')) {
      pk.sel = { s: parseISO(state.range.from), e: parseISO(state.range.to) }; pk.pick = null; pk.hover = null; pk.preset = state.range.preset;
      pk.view = new Date(pk.sel.e.getFullYear(), pk.sel.e.getMonth() - 1, 1); pkAll();
    }
  };
  $('#popCancel').onclick = () => $('#pop').classList.toggle('open', false);
  $('#popApply').onclick = () => {
    // Premier jour cliqué sans second clic : période d'un seul jour (le survol d'autres jours ne compte pas)
    const a = pk.pick || pk.sel.s, z = pk.pick ? pk.pick : (pk.sel.e || pk.sel.s);
    if (!a) return;
    state.range = { from: iso(a <= z ? a : z), to: iso(a <= z ? z : a), preset: pk.preset }; saveRange();
    pk.pick = null; pk.hover = null;
    $('#pop').classList.toggle('open', false); renderView();
  };
  // quand la souris quitte les calendriers, l'aperçu de la plage revient au jour de départ
  $('#cals').addEventListener('mouseleave', () => { if (pk.pick) { pk.hover = null; pkPaint(); } });
}
if (!window.__pkBound) { window.__pkBound = true; document.addEventListener('click', (e) => { if (!e.composedPath().some((n) => n.id === 'drWrap')) $('#pop')?.classList.toggle('open', false); }); }

/* ---------- premier lancement / démarrage vide ---------- */
function firstRun(v) {
  v.innerHTML = `<div class="login" style="margin-top:6vh"><div class="hero"><div><h2>Bienvenue 👋</h2><p>Crée ta première boutique. Rien n'est pré-rempli : l'app reste vide jusqu'à ce que tu connectes Shopify et Google Ads, ou que tu saisisses toi-même tes chiffres.</p></div></div>
    <form class="card" id="nf"><div class="frow"><label class="f" style="flex:1">Nom de la boutique<input name="n" required maxlength="80" placeholder="Ma boutique"></label></div>
    <div class="row-actions"><button class="btn pri">Créer ma boutique</button><button type="button" class="btn ghost" id="dm">Essayer avec une boutique démo</button></div></form></div>`;
  $('#nf').onsubmit = async (e) => { e.preventDefault(); const r = await api('/shops', 'POST', { name: e.target.n.value }); state.shops = await api('/shops'); state.shopId = r.id; state.view = 'connections'; render(); };
  $('#dm').onclick = () => $('#demo').click();
}

function onboarding(v, s) {
  const gDone = s.gadsConnected && s.gadsImported;
  const step = (n, done, cur, title, text, btn) => `<div class="step ${done ? 'done' : cur ? 'cur' : ''}"><div class="n">${done ? '✓' : n}</div><div><h4>${title}</h4><p>${text}</p></div>${btn}</div>`;
  v.innerHTML = `<div class="hero"><div><h2>Branchons « ${esc(s.name)} »</h2><p>Aucune donnée n'est inventée ni imposée : tout reste vide jusqu'à ce que tu connectes tes sources ou que tu saisisses tes chiffres.</p></div><span class="sp"></span><button class="btn ghost" id="dm">Essayer avec une boutique démo</button></div>
    <div class="steps">
      ${step(1, true, false, 'Boutique créée', 'La devise est reprise automatiquement de Shopify.', '<span></span>')}
      ${step(2, s.shopifyConnected, !s.shopifyConnected, 'Connecter Shopify', 'Ventes, remboursements et coût d\'achat arrivent automatiquement.', `<button class="btn ${s.shopifyConnected ? 'ghost' : 'pri'}" data-go="connections">${s.shopifyConnected ? 'Gérer' : 'Connecter'}</button>`)}
      ${step(3, gDone, s.shopifyConnected && !gDone, 'Connecter Google Ads', 'Dépenses, impressions et clics jour par jour.', `<button class="btn" data-go="connections">${gDone ? 'Gérer' : 'Connecter'}</button>`)}
      ${step(4, false, false, 'Ajouter tes charges <span class="pill">optionnel</span>', 'Outils, applications, TVA déductible… ou laisse vide.', '<button class="btn ghost" data-go="expenses">Ajouter</button>')}
    </div>
    <div class="kpis" style="margin-top:18px">${['Vente', 'Dépenses pub', 'Marge brute', 'Marge nette'].map((l) => `<div class="card kpi"><small>${l}</small><div class="v mut">—</div><span class="chip n">Pas de données</span></div>`).join('')}</div>`;
  $$('[data-go]', v).forEach((b) => b.onclick = () => { state.view = b.dataset.go; render(); });
  $('#dm').onclick = () => $('#demo').click();
}

/* ---------- blocs de rapport ---------- */
function kpis(c, p) {
  return `<div class="kpis">
    <div class="card kpi"><small>Vente TTC</small><div class="v">${money(c.vente)}</div>${delta(c.vente, p.vente)}</div>
    <div class="card kpi"><small>Dépenses pub</small><div class="v">${money(c.ads)}</div>${delta(c.ads, p.ads, true)}</div>
    <div class="card kpi"><small>Marge brute</small><div class="v ${cls(c.margeBrute)}">${money(c.margeBrute)}</div><span class="chip ${c.margeBrute >= 0 ? 'g' : 'b'}">${pct(c.pctMargeBrute)} de la vente</span></div>
    <div class="card kpi"><small>Marge nette</small><div class="v ${cls(c.margeNette)}">${money(c.margeNette)}</div><span class="chip ${c.margeNette >= 0 ? 'g' : 'b'}">${pct(c.pctMargeNette)} de la vente</span></div></div>`;
}
function cascade(c) {
  const w = (x) => c.vente > 0 ? Math.min(100, Math.max(0, Math.abs(x) / c.vente * 100)) : 0;
  const r = (label, x, color, tot) => `<div class="r ${tot ? 'tot' : ''}"><span>${label}</span><div class="bar"><i style="width:${w(x)}%;background:${color}"></i></div><b class="${tot ? cls(x) : ''}">${x ? money(x) : '—'}</b></div>`;
  return `<div class="card"><h3>De la vente à la marge nette</h3><p class="sub">Où part chaque euro encaissé</p><div class="wf">
    ${r('Vente', c.vente, 'var(--good)')}${r('− Produit', c.produit, '#f59e0b')}${c.importFees ? r('− Import / douane', c.importFees, '#d97706') : ''}${r('− Publicité', c.ads, 'var(--bad)')}${r('− Charges fixes', c.fixes, '#8b5cf6')}${r('− Frais paiement', c.fees, '#64748b')}
    ${r('= Marge brute', c.margeBrute, 'var(--brand)', true)}${r('− TVA · Impôt', c.tva + c.impot, '#94a3b8')}${c.social ? r('− URSSAF / cotisations', c.social, '#64748b') : ''}${r('= Marge nette', c.margeNette, c.margeNette >= 0 ? 'var(--good)' : 'var(--bad)', true)}</div></div>`;
}
const tile = (l, v) => `<div><small>${l}</small><b>${v}</b></div>`;
function ratios(c, set) {
  return `<div class="card"><h3>Performance pub</h3><p class="sub">Sur la période choisie</p><div class="tiles">
      ${tile('R-ROI (vente / pub)', xr(c.rRoi))}${tile('C-ROI (cash / pub)', xr(c.cRoi))}${tile('ROI seuil', xr(c.breakEvenRoi))}${tile('CPA', money(c.cpa, 2))}${tile('Panier moyen', money(c.aov, 2))}${tile('Commandes', c.orders)}</div></div>
    <div class="card"><h3>En % de la vente</h3><p class="sub">Comme dans ton tableur</p><div class="tiles">
      ${tile('Coût pub', pct(c.pctPub))}${tile('Coût produit', pct(c.pctProduit))}${tile('Coût app/outils', pct(c.pctFixes))}${tile('Frais paiement', pct(c.pctFees))}${c.importFees ? tile('Coût import', pct(c.pctImport)) : ''}${c.social ? tile('URSSAF', pct(c.pctSocial)) : ''}
      ${tile('Marge brut', pct(c.pctMargeBrute))}${tile('Coût TVA', pct(c.pctTva))}${tile('Coût IS', pct(c.pctImpot))}${tile('Marge net', pct(c.pctMargeNette))}</div></div>
    <div class="card"><h3>TVA &amp; impôt</h3><p class="sub">Taux TVA : ${set ? (set.vatRate ? set.vatRate + ' %' : 'non défini') : '—'} · Taux IS : ${set ? (set.taxRate ? set.taxRate + ' %' : 'non défini') : '—'}</p><div class="tiles">
      ${tile('TVA collectée', money(c.tvaCollectee, 2))}${tile('TVA déductible', money(c.tvaDeductible, 2))}${tile('TVA à payer', money(c.tva, 2))}${tile('Impôt', money(c.impot, 2))}</div></div>`;
}
function missingRates(s) {
  const m = [];
  if (!s.feePct && !s.feeFixed) m.push('frais de paiement'); if (!s.vatRate) m.push('TVA'); if (!s.taxRate) m.push('impôt (IS)');
  return m.length ? `<div class="warnbox">ℹ️ Non renseigné : <b>${m.join(', ')}</b> — ces lignes valent 0 dans le calcul (rien n'est supposé à ta place). <a href="#" class="lnk" data-go="settings">Les renseigner</a></div>` : '';
}

/* ---------- vues ---------- */
const VIEWS = {};

VIEWS.overview = async (v) => {
  const s = shop();
  const [r, h, d] = await Promise.all([api(`/shops/${s.id}/report?${q()}`), api(`/shops/${s.id}/history?months=6`), api(`/shops/${s.id}/daily?${q()}`)]);
  if (!r.hasData) return onboarding(v, s);
  const c = r.current;
  v.innerHTML = `${missingRates(s)}${kpis(c, r.previous)}
    <div class="two">${cascade(c)}<div style="display:grid;gap:14px;align-content:start">${ratios(c, r.settings)}</div></div>
    <div class="card cardgap"><h3>Suivi quotidien</h3><p class="sub">Les derniers jours de la période · <a href="#" class="lnk" data-go="daily">Voir tout le suivi</a></p>
      <div class="sc"><table><thead><tr><th>Date</th><th>Adspend</th><th>Sales #</th><th>Sales</th><th>Cash</th><th>P/L</th><th>R-ROI</th></tr></thead><tbody>
      ${d.days.slice(0, 5).map((x) => `<tr><td>${parseISO(x.date).toLocaleDateString('fr-FR')}</td><td>${money(x.adspend, 2)}</td><td>${x.sales}</td><td>${x.salesAmount ? money(x.salesAmount, 2) : '—'}</td><td>${x.cash ? money(x.cash, 2) : '—'}</td><td class="${cls(x.pl)}">${money(x.pl, 2)}</td><td>${xr(x.rRoi)}</td></tr>`).join('') || '<tr><td colspan="7" class="mut">Aucun jour</td></tr>'}</tbody></table></div></div>
    <div class="card"><h3>Historique mensuel</h3><p class="sub">6 derniers mois, indépendamment de la période choisie</p><div class="sc"><table><thead><tr><th>Mois</th><th>Cmd</th><th>Vente</th><th>Ads</th><th>Produit</th><th>Charges fixes</th><th>Marge brut</th><th>Marge net</th><th>Net %</th><th>R-ROI</th></tr></thead><tbody>
      ${[...h.months, h.total].map((x) => `<tr class="${x.month === 'Total' ? 'tot' : ''}"><td>${x.month}</td><td>${x.orders}</td><td>${money(x.vente)}</td><td>${money(x.ads)}</td><td>${money(x.produit)}</td><td>${money(x.fixes)}</td><td class="${cls(x.margeBrute)}">${money(x.margeBrute)}</td><td class="${cls(x.margeNette)}">${money(x.margeNette)}</td><td>${pct(x.pctMargeNette)}</td><td>${xr(x.rRoi)}</td></tr>`).join('')}</tbody></table></div></div>`;
  $$('[data-go]', v).forEach((a) => a.onclick = (e) => { e.preventDefault(); state.view = a.dataset.go; render(); });
};

VIEWS.all = async (v) => {
  const o = await api(`/overview?${q()}`), m = o.total;
  if (!o.hasData) { v.innerHTML = '<div class="card empty"><div><b>Aucune donnée pour le moment</b>Connecte Shopify ou Google Ads dans une de tes boutiques.</div></div>'; return; }
  const rows = [...o.shops].sort((a, b) => b.margeNette - a.margeNette);
  v.innerHTML = `${o.currencies.length > 1 ? `<div class="warnbox">⚠ Devises différentes (${esc(o.currencies.join(', '))}) : les montants sont additionnés sans conversion.</div>` : ''}
    ${kpis(m, o.previous)}<div class="two">${cascade(m)}<div style="display:grid;gap:14px;align-content:start">${ratios(m, null)}</div></div>
    <div class="card"><h3>Comparatif par boutique</h3><p class="sub">Classées par marge nette</p><div class="sc"><table><thead><tr><th>Boutique</th><th>Cmd</th><th>Vente</th><th>Ads</th><th>Produit</th><th>Charges fixes</th><th>Marge brut</th><th>Marge net</th><th>Net %</th><th>R-ROI</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><a href="#" class="lnk" data-go="${r.id}">${esc(r.name)}${r.isDemo ? ' (démo)' : ''}</a></td><td>${r.orders}</td><td>${money(r.vente)}</td><td>${money(r.ads)}</td><td>${money(r.produit)}</td><td>${money(r.fixes)}</td><td class="${cls(r.margeBrute)}">${money(r.margeBrute)}</td><td class="${cls(r.margeNette)}">${money(r.margeNette)}</td><td>${pct(r.pctMargeNette)}</td><td>${xr(r.rRoi)}</td></tr>`).join('')}
    <tr class="tot"><td>Total</td><td>${m.orders}</td><td>${money(m.vente)}</td><td>${money(m.ads)}</td><td>${money(m.produit)}</td><td>${money(m.fixes)}</td><td class="${cls(m.margeBrute)}">${money(m.margeBrute)}</td><td class="${cls(m.margeNette)}">${money(m.margeNette)}</td><td>${pct(m.pctMargeNette)}</td><td>${xr(m.rRoi)}</td></tr></tbody></table></div></div>`;
  $$('[data-go]', v).forEach((a) => a.onclick = (e) => { e.preventDefault(); state.shopId = Number(a.dataset.go); state.view = 'overview'; render(); });
};

/* Récap semaine par semaine : survol = détail dans une bulle, clic = détail sous la ligne, export CSV pour garder une trace */
VIEWS.weeks = async (v) => {
  const s = shop(), n = state.weeksN || 12;
  const r = await api(`/shops/${s.id}/weekly?weeks=${n}`), rows = r.weeks;
  const fd = (d, y) => parseISO(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}) });
  const lbl = (w) => `${fd(w.from)} → ${fd(w.to, true)}`;
  const line = (l, val, cl = '', bold) => `<tr class="${bold ? 'b' : ''}"><td>${l}</td><td class="${cl}">${val}</td></tr>`;
  const recap = (w) => `<table class="tt"><tbody>
    ${line('Vente TTC', money(w.vente, 2))}${line('− Produit', money(w.produit, 2))}${w.importFees ? line('− Import / douane', money(w.importFees, 2)) : ''}${line('− Publicité', money(w.ads, 2))}
    ${line('− Charges fixes', money(w.fixes, 2))}${line('− Frais de paiement', money(w.fees, 2))}${line('= Marge brute', money(w.margeBrute, 2), cls(w.margeBrute), true)}
    ${line('− TVA · Impôt', money(w.tva + w.impot, 2))}${w.social ? line('− URSSAF / cotisations', money(w.social, 2)) : ''}${line('= Marge nette', `${money(w.margeNette, 2)} <span class="mut">(${pct(w.pctMargeNette)})</span>`, cls(w.margeNette), true)}
    <tr><td colspan="2"><hr></td></tr>
    ${line('Commandes · panier moyen', `${w.orders} · ${money(w.aov, 2)}`)}${line('R-ROI · CPA', `${xr(w.rRoi)} · ${money(w.cpa, 2)}`)}${line('Clics · impressions', `${num2(w.clicks)} · ${num2(w.impressions)}`)}</tbody></table>`;
  const T = r.total;
  v.innerHTML = `<div class="row"><label class="f" style="width:230px">Afficher<select id="wn">${[8, 12, 26, 52].map((k) => `<option value="${k}" ${k === n ? 'selected' : ''}>${k} dernières semaines</option>`).join('')}</select></label>
      <span class="sp" style="flex:1"></span><button class="btn" id="wkCsv">⬇ Exporter en CSV</button></div>
    <div class="card"><h3>Récap par semaine</h3><p class="sub">Semaines du lundi au dimanche. <b>Survole</b> une ligne pour voir le détail, <b>clique</b> dessus pour l'ouvrir. La semaine en cours est partielle.</p>
    <div class="sc"><table><thead><tr><th>Semaine</th><th>Cmd</th><th>Vente</th><th>Pub</th><th>Produit</th><th>Charges fixes</th><th>Marge brute</th><th>Marge nette</th><th>Net %</th><th>R-ROI</th><th>CPA</th></tr></thead><tbody>
    ${rows.map((w, i) => `<tr class="wk ${w.orders || w.ads ? '' : 'mut'}" data-i="${i}"><td class="tl">${lbl(w)}${w.partial ? ' <span class="pill">en cours</span>' : ''}</td><td>${w.orders}</td><td>${money(w.vente)}</td><td>${money(w.ads)}</td><td>${money(w.produit)}</td><td>${money(w.fixes)}</td>
      <td class="${cls(w.margeBrute)}">${money(w.margeBrute)}</td><td class="${cls(w.margeNette)}">${money(w.margeNette)}</td><td>${pct(w.pctMargeNette)}</td><td>${xr(w.rRoi)}</td><td>${money(w.cpa, 2)}</td></tr>
      <tr class="wkd" id="wkd${i}" hidden><td colspan="11"><div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start"><div style="min-width:300px;flex:1">${recap(w)}</div>
        <button class="btn" data-open="${i}">Ouvrir cette semaine dans la Vue d'ensemble</button></div></td></tr>`).join('')}
    <tr class="tot"><td class="tl">Total (${rows.length} semaines)</td><td>${T.orders}</td><td>${money(T.vente)}</td><td>${money(T.ads)}</td><td>${money(T.produit)}</td><td>${money(T.fixes)}</td><td class="${cls(T.margeBrute)}">${money(T.margeBrute)}</td><td class="${cls(T.margeNette)}">${money(T.margeNette)}</td><td>${pct(T.pctMargeNette)}</td><td>${xr(T.rRoi)}</td><td>${money(T.cpa, 2)}</td></tr>
    </tbody></table></div></div>`;

  $('#wn').onchange = (e) => { state.weeksN = Number(e.target.value); renderView(); };
  // bulle de détail au survol (une seule, partagée)
  let tip = $('#tip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'tip'; tip.className = 'tip'; document.body.appendChild(tip); }
  const place = (e) => { const x = Math.min(e.clientX + 18, innerWidth - tip.offsetWidth - 12), y = Math.min(e.clientY + 18, innerHeight - tip.offsetHeight - 12); tip.style.left = Math.max(8, x) + 'px'; tip.style.top = Math.max(8, y) + 'px'; };
  $$('tr.wk', v).forEach((tr) => {
    const w = rows[+tr.dataset.i];
    tr.addEventListener('mouseenter', (e) => { tip.innerHTML = `<b>Semaine du ${lbl(w)}</b>${w.partial ? ' <span class="pill">en cours</span>' : ''}${recap(w)}`; tip.style.display = 'block'; place(e); });
    tr.addEventListener('mousemove', place);
    tr.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    tr.addEventListener('click', () => { tip.style.display = 'none'; const d = $('#wkd' + tr.dataset.i); d.hidden = !d.hidden; });
  });
  $$('[data-open]', v).forEach((b) => b.onclick = () => {
    const w = rows[+b.dataset.open]; state.range = { from: w.from, to: w.until, preset: 'Personnalisé' }; saveRange(); state.view = 'overview'; render();
  });
  // export CSV (séparateur « ; », virgule décimale, accents conservés : s'ouvre directement dans Excel / Numbers)
  $('#wkCsv').onclick = () => {
    const head = ['Du', 'Au', 'Statut', 'Commandes', 'Vente TTC', 'Produit', 'Import', 'Publicité', 'Charges fixes', 'Frais paiement', 'Marge brute', 'TVA', 'Impôt', 'URSSAF', 'Marge nette', 'Marge nette %', 'R-ROI', 'C-ROI', 'CPA', 'Panier moyen', 'Clics', 'Impressions'];
    const num = (x) => (x == null ? '' : String(x).replace('.', ','));
    const lines = rows.map((w) => [w.from, w.until, w.partial ? 'en cours' : 'terminée', w.orders, w.vente, w.produit, w.importFees, w.ads, w.fixes, w.fees, w.margeBrute, w.tva, w.impot, w.social, w.margeNette, w.pctMargeNette, w.rRoi, w.cRoi, w.cpa, w.aov, w.clicks, w.impressions].map((x, k) => (k < 3 ? x : num(x))).join(';'));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + [head.join(';'), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `recap-semaines-${s.name.replace(/[^\w-]+/g, '-')}-${iso(today())}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  };
};

VIEWS.daily = async (v) => {
  const s = shop(), d = await api(`/shops/${s.id}/daily?${q()}`), T = d.total;
  const cell = (r, k, unit) => r.google || r.date === 'Total' ? (unit ? money(r[k], 2) : num2(r[k]))
    : `<input class="mini" type="number" step="${unit ? '0.01' : '1'}" min="0" data-day="${r.date}" data-k="${k}" value="${r[k] || ''}" placeholder="0">`;
  v.innerHTML = `<div class="card"><h3>Suivi quotidien</h3><p class="sub">Adspend / impressions / clics : automatiques si Google Ads est connecté, sinon saisis-les. Rien n'est écrasé sur les jours que tu remplis.</p>
    <div class="sc"><table><thead><tr><th>Date</th><th>Adspend</th><th>Impr.</th><th>CPM</th><th>Clics</th><th>CTR</th><th>CPC</th><th>Sales #</th><th>Sales</th><th>Cash</th><th>CPA</th><th>P/L</th><th>R-ROI</th><th>C-ROI</th><th>Note</th></tr></thead><tbody>
    ${[T, ...d.days].map((r) => `<tr class="${r.date === 'Total' ? 'tot' : ''}"><td>${r.date === 'Total' ? 'Total' : parseISO(r.date).toLocaleDateString('fr-FR')}</td>
      <td>${cell(r, 'adspend', true)}</td><td>${cell(r, 'impressions')}</td><td>${money(r.cpm, 2)}</td><td>${cell(r, 'clicks')}</td><td>${pct(r.ctr)}</td><td>${money(r.cpc, 2)}</td>
      <td>${r.sales}</td><td>${r.salesAmount ? money(r.salesAmount, 2) : '—'}</td><td>${r.cash ? money(r.cash, 2) : '—'}</td><td>${money(r.cpa, 2)}</td>
      <td class="${cls(r.pl)}">${money(r.pl, 2)}</td><td>${xr(r.rRoi)}</td><td>${xr(r.cRoi)}</td>
      <td>${r.date === 'Total' ? '' : `<input class="note" data-day="${r.date}" data-k="note" value="${esc(r.note)}" placeholder="+ ajouter">`}</td></tr>`).join('')}</tbody></table></div>
    <p class="sub" style="margin-top:12px">Cash collected = encaissé − remboursé (Shopify) · P/L = cash − adspend · R-ROI = sales / adspend · C-ROI = cash / adspend.</p></div>`;
  $$('[data-day]', v).forEach((i) => i.onchange = async () => {
    const body = i.dataset.k === 'note' ? { note: i.value }
      : Object.fromEntries($$(`[data-day="${i.dataset.day}"][data-k]:not(.note)`, v).map((x) => [x.dataset.k, x.value || 0]));
    try { await api(`/shops/${s.id}/daily/${i.dataset.day}`, 'PUT', body); renderView(); } catch (e) { alert(e.message); }
  });
};

const CATS = { tools: 'Outils', apps: 'Applications', social: 'URSSAF / cotisations', import: 'Import / douane', other: 'Autres charges fixes', ads: 'Publicité hors Google Ads', vat: 'TVA déductible' };
const BASES = { vente: 'de la vente (CA)', cash: 'de l\'encaissé (cash)', produit: 'du coût produit' };
VIEWS.expenses = async (v) => {
  const s = shop(), list = await api(`/shops/${s.id}/expenses`), cm = iso(today()).slice(0, 7);
  v.innerHTML = `<div class="card cardgap"><h3>Ajouter une charge</h3><p class="sub">Facultatif. La pub Google Ads est importée toute seule. Un montant « chaque mois » est proratisé au nombre de jours de la période affichée ; un <b>pourcentage</b> (URSSAF, import…) s'applique à tes ventes réelles de la période.</p>
    <form class="frow" id="ef"><label class="f">Catégorie<select name="category">${Object.entries(CATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <label class="f">Libellé<input name="label" placeholder="Klaviyo, URSSAF, droits d'import…" required></label>
    <label class="f">Type<select name="unit"><option value="amount">Montant fixe (€)</option><option value="pct">Pourcentage (%)</option></select></label>
    <label class="f" id="baseWrap" style="display:none">Calculé sur<select name="base">${Object.entries(BASES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <label class="f"><span id="amtLbl">Montant (€)</span><input name="amount" type="number" step="0.01" min="0" required style="width:120px"></label>
    <label class="f">À partir du mois<input type="month" name="month" value="${cm}" required></label>
    <label class="f" style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="recurring" checked> chaque mois</label>
    <button class="btn pri">Ajouter</button></form><div class="err" id="ee"></div></div>
    ${Object.entries(CATS).map(([k, l]) => { const rows = list.filter((e) => e.category === k); if (!rows.length) return '';
      const fixed = rows.filter((e) => e.unit !== 'pct').reduce((t, e) => t + e.amount, 0), hasPct = rows.some((e) => e.unit === 'pct');
      return `<div class="card cardgap"><h3>${l} <span class="mut">${fixed ? '· ' + money(fixed, 2) : ''}${hasPct ? ' · + pourcentage' : ''}</span></h3><div class="sc"><table><tbody>
      ${rows.map((e) => `<tr><td>${esc(e.label)}</td><td class="mut">${e.recurring ? 'chaque mois depuis ' + e.month : e.month}</td><td>${e.unit === 'pct' ? num2(e.amount) + ' % ' + (BASES[e.base] || '') : money(e.amount, 2)}</td><td><button class="btn ghost" data-d="${e.id}" aria-label="Supprimer">✕</button></td></tr>`).join('')}</tbody></table></div></div>`; }).join('') || '<div class="card empty"><div><b>Aucune charge</b>Tout reste à zéro tant que tu n\'en ajoutes pas.</div></div>'}`;
  $('#ef').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/shops/${s.id}/expenses`, 'POST', { month: f.month.value, category: f.category.value, label: f.label.value, amount: f.amount.value, recurring: f.recurring.checked, unit: f.unit.value, base: f.base.value }); renderView(); }
    catch (er) { $('#ee').textContent = er.message; }
  };
  // Pourcentage : on affiche la base de calcul ; URSSAF et import proposent le pourcentage par défaut (modifiable)
  const syncUnit = () => {
    const f = $('#ef'), pctMode = f.unit.value === 'pct';
    $('#baseWrap').style.display = pctMode ? '' : 'none';
    $('#amtLbl').textContent = pctMode ? 'Taux (%)' : 'Montant (€)';
    f.amount.max = pctMode ? 100 : '';
  };
  $('#ef').unit.onchange = syncUnit;
  $('#ef').category.onchange = (e) => {
    const f = $('#ef');
    if (e.target.value === 'social' || e.target.value === 'import') { f.unit.value = 'pct'; f.base.value = e.target.value === 'import' ? 'produit' : 'cash'; }
    else if (e.target.value === 'ads' || e.target.value === 'vat') f.unit.value = 'amount';
    syncUnit();
  };
  $$('[data-d]', v).forEach((b) => b.onclick = async () => {
    try { await api(`/shops/${s.id}/expenses/${b.dataset.d}`, 'DELETE'); renderView(); } catch (er) { alert('Suppression impossible : ' + er.message); }
  });
};

VIEWS.products = async (v) => {
  const s = shop(), [list, tr] = await Promise.all([api(`/shops/${s.id}/products`), api(`/shops/${s.id}/tiers`)]);
  const usd = s.costUsdPerEur > 0, cur = usd ? '$' : '€';       // devise dans laquelle tu saisis tes coûts (Réglages)
  const costTxt = (c) => usd ? `${num2(c)} $ <span class="mut">(≈ ${money(c / s.costUsdPerEur, 2)})</span>` : money(c, 2);
  const tierTxt = (ts) => ts.map((t) => `${t.qty} pièce${t.qty > 1 ? 's' : ''} : ${costTxt(t.cost)}`).join(' · ');
  v.innerHTML = `<div class="card cardgap"><h3>Coût par quantité <span class="pill">achats groupés</span></h3>
    <p class="sub">Ton fournisseur te facture moins cher par pièce quand le client en prend plusieurs ? Indique le coût <b>total</b> pour 1, 2, 3… pièces (par exemple 1 pièce = 8,60 € · 2 pièces = 12,80 € · 3 pièces = 16,90 €) : une commande de 2 pièces compte alors 12,80 €, pas 2 × 8,60 €. Au-delà du dernier palier, l'app prolonge avec le coût moyen par pièce de ce palier. Cette règle passe avant le coût Shopify et le pourcentage par défaut.</p>
    <form id="tf"><div class="frow"><label class="f">Produit (nom exact vendu)<input name="title" list="titles" required autocomplete="off" placeholder="Choisis ou tape le nom du produit" style="min-width:300px"></label></div>
      <datalist id="titles">${tr.titles.map((t) => `<option value="${esc(t.title)}"></option>`).join('')}</datalist>
      <div id="tRows" style="display:grid;gap:8px;margin-bottom:10px"></div>
      <div class="row-actions"><button type="button" class="btn ghost" id="addTier">+ palier</button><button class="btn pri">Enregistrer</button></div><div class="err" id="te"></div></form>
    ${tr.products.length ? `<div class="sc" style="margin-top:12px"><table><tbody>${tr.products.map((p) => `<tr><td class="tl">${esc(p.title)}</td><td class="tl mut">${tierTxt(p.tiers)}</td>
      <td><button class="btn ghost" data-edit="${esc(p.title)}">Modifier</button> <button class="btn ghost" data-deltier="${esc(p.title)}" aria-label="Supprimer">✕</button></td></tr>`).join('')}</tbody></table></div>` : ''}</div>
    <div class="card"><h3>Coût d'achat par produit (SKU)</h3><p class="sub">Le coût vient du champ « Coût par article » de Shopify. S'il manque, indique-le ici : ta valeur est prioritaire. Sans coût, le % par défaut des Réglages s'applique (0 si non défini).</p>
    <div class="sc"><table><thead><tr><th>SKU</th><th class="tl">Produit</th><th>Prix de vente</th><th>Coût Shopify</th><th>Coût manuel (${cur})</th><th>Vendus</th></tr></thead><tbody>
    ${list.map((p) => `<tr><td>${esc(p.sku)}</td><td class="tl">${esc(p.title)}</td><td>${money(p.price, 2)}</td><td>${p.shopifyCost ? money(p.shopifyCost, 2) : '<span class="neg">manquant</span>'}</td>
      <td><input type="number" step="0.01" min="0" class="mini" data-sku="${esc(p.sku)}" value="${p.overrideCost ?? ''}" placeholder="auto"></td><td>${p.sold}</td></tr>`).join('') || '<tr><td colspan="6" class="mut">Aucun produit vendu pour l\'instant. Connecte Shopify pour les voir.</td></tr>'}</tbody></table></div></div>`;
  $$('[data-sku]', v).forEach((i) => i.onchange = async () => {
    try { await api(`/shops/${s.id}/products/${encodeURIComponent(i.dataset.sku)}`, 'PUT', { cost: i.value === '' ? null : i.value }); } catch (e) { alert(e.message); }
  });

  // Paliers de coût par quantité
  const drawTiers = (ts) => {
    $('#tRows').innerHTML = ts.map((t, k) => `<div class="row-actions"><label class="f" style="flex-direction:row;align-items:center;gap:6px">pour <input class="mini" style="width:64px" type="number" min="1" step="1" data-tq="${k}" value="${t.qty}"> pièce(s) → coût total <input class="mini" type="number" min="0" step="0.01" data-tc="${k}" value="${t.cost}" placeholder="0,00"> ${cur}</label></div>`).join('');
  };
  const readTiers = () => $$('[data-tq]', v).map((q, k) => ({ qty: q.value, cost: $(`[data-tc="${k}"]`, v).value })).filter((t) => t.qty !== '' && t.cost !== '');
  drawTiers([{ qty: 1, cost: '' }, { qty: 2, cost: '' }, { qty: 3, cost: '' }]);
  $('#addTier').onclick = () => { const cur = $$('[data-tq]', v).map((q, k) => ({ qty: q.value, cost: $(`[data-tc="${k}"]`, v).value })); drawTiers([...cur, { qty: Math.max(0, ...cur.map((t) => Number(t.qty) || 0)) + 1, cost: '' }]); };
  $('#tf').onsubmit = async (e) => {
    e.preventDefault(); $('#te').textContent = '';
    const tiers = readTiers();
    if (!tiers.length) { $('#te').textContent = 'Indique au moins un palier (quantité et coût total).'; return; }
    try { await api(`/shops/${s.id}/tiers`, 'PUT', { title: $('#tf [name=title]').value, tiers }); renderView(); } catch (er) { $('#te').textContent = er.message; }
  };
  $$('[data-edit]', v).forEach((b) => b.onclick = () => {
    const p = tr.products.find((x) => x.title === b.dataset.edit); $('#tf [name=title]').value = p.title; drawTiers(p.tiers); $('#tf').scrollIntoView({ behavior: 'smooth' });
  });
  $$('[data-deltier]', v).forEach((b) => b.onclick = async () => {
    if (!confirm('Supprimer les paliers de « ' + b.dataset.deltier + ' » ?')) return;
    try { await api(`/shops/${s.id}/tiers`, 'PUT', { title: b.dataset.deltier, tiers: [] }); renderView(); } catch (er) { alert('Suppression impossible : ' + er.message); }
  });
};

/* Connexions : Shopify + Google Ads en étapes */
const GSTEPS = ['Autoriser', 'Compte', 'Historique', 'Terminé'];
const GLOGO = '<svg width="34" height="34" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.4 42.6 14.5 48 24 48z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-2.9-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#EA4335" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.7 6c4.5-4.2 6.6-10.3 6.6-17.4z"/></svg>';
VIEWS.connections = async (v) => {
  const s = shop();
  const shMode = state.shMode || (s.shopifyConnected && !s.shopifyClientId ? 'legacy' : 'dev');
  const gstep = !s.gadsConnected ? 1 : !s.gadsCustomerId ? 2 : !s.gadsImported ? 3 : 4;
  v.innerHTML = `<div class="card cardgap" style="max-width:800px"><div style="display:flex;gap:10px;align-items:center;margin-bottom:6px"><h3 style="font-size:17px;margin:0">Shopify</h3>${s.shopifyConnected ? '<span class="pill g">connecté</span>' : ''}</div>
    <p class="sub">Ventes, remboursements, encaissements et coût d'achat. Accès en <b>lecture seule</b> (garanti par Shopify).</p>
    <div class="seg" id="shmode" style="margin-bottom:10px">${[['dev', 'Dev Dashboard (nouveau)'], ['legacy', 'Ancien jeton shpat_']].map(([k, l]) => `<button type="button" data-m="${k}" class="${shMode === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${shMode === 'dev' ? `<details class="how" ${s.shopifyConnected ? '' : 'open'}><summary>Comment obtenir le Client ID et le Client secret ?</summary><ol>
      <li>Va sur <b>dev.shopify.com</b> → <i>Applis</i> → <i>Créer une appli</i> → « Start from Dev Dashboard », donne-lui un nom</li>
      <li>Dans la <i>Version</i> de l'appli, coche les droits : <code>read_orders</code>, <code>read_products</code>, <code>read_inventory</code> (+ <code>read_all_orders</code> pour plus de 60 jours), puis <b>Release</b></li>
      <li>Sur la page de l'appli, clique <b>Install app</b> et choisis ta boutique</li>
      <li>Onglet <i>Settings</i> : copie le <b>Client ID</b> et le <b>Client secret</b>. L'app s'occupe du reste (un jeton de 24 h est renouvelé automatiquement)</li></ol>
      <p class="sub" style="margin-top:8px">⚠ L'appli et la boutique doivent être dans la même organisation du Dev Dashboard, sinon Shopify répond « shop_not_permitted ».</p></details>`
    : `<details class="how"><summary>Comment obtenir le jeton ?</summary><ol><li>Réservé aux anciennes applis personnalisées déjà créées dans l'admin Shopify (Paramètres → Applications → Développer des applications)</li>
      <li>Droits : <code>read_orders</code>, <code>read_products</code>, <code>read_inventory</code></li><li>Copier le jeton d'accès Admin API (shpat_…)</li></ol></details>`}
    <form class="frow" id="sf"><label class="f">Domaine (.myshopify.com)<input name="d" type="text" inputmode="url" autocomplete="off" data-lpignore="true" data-1p-ignore placeholder="ma-boutique.myshopify.com" value="${esc(s.shopifyDomain || '')}"></label>
      ${shMode === 'dev'
        ? `<label class="f">Client ID<input name="cid" autocomplete="off" data-lpignore="true" data-1p-ignore value="${esc(s.shopifyClientId || '')}"></label><label class="f">Client secret<input name="cs" type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore placeholder="${s.shopifyConnected ? '•••• enregistré' : ''}"></label>`
        : `<label class="f">Jeton Admin API<input name="t" type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore placeholder="${s.shopifyConnected ? '•••• enregistré' : 'shpat_…'}"></label>`}
      <button class="btn pri">Enregistrer et importer</button>${s.shopifyConnected ? '<button type="button" class="btn ghost" id="sd">Déconnecter</button>' : ''}</form><div class="err" id="se"></div></div>
    <div class="card cardgap" style="max-width:800px"><div style="display:flex;gap:12px;align-items:center;margin-bottom:6px">${GLOGO}<div><h3 style="font-size:17px;margin:0">Google Ads · import d'un export <span class="pill g">le plus simple</span></h3>
      <p class="sub" style="margin:0">Aucune connexion à ton compte Google : tu télécharges un fichier depuis Google Ads et tu le déposes ici. <b>Zéro risque pour ton compte.</b></p></div></div>
      <details class="how" open><summary>Comment exporter depuis Google Ads ?</summary><ol>
        <li>Dans Google Ads, ouvre <b>Campagnes</b> et règle la période (par exemple « 30 derniers jours » ou toute la période voulue).</li>
        <li>Clique sur <b>Segmenter</b> → <b>Heure</b> → <b>Jour</b> : une ligne par jour.</li>
        <li>Vérifie que les colonnes <b>Coût</b>, <b>Impr.</b> et <b>Clics</b> sont affichées (bouton « Colonnes »).</li>
        <li>Clique sur l'icône <b>Télécharger</b> → <b>.csv</b>, puis dépose le fichier ci-dessous.</li></ol>
        <p class="sub" style="margin-top:8px">Les libellés exacts peuvent varier selon ta langue. Les lignes de titre et de total sont ignorées, plusieurs campagnes par jour sont additionnées, et tu peux refaire l'import quand tu veux : les jours déjà importés sont remplacés. Les montants sont pris tels quels : ton compte Google Ads doit être dans la même devise que ta boutique.</p></details>
      <div id="csvDrop" class="drop"><div style="font-size:26px">📄</div><b>Glisse ton fichier .csv ici</b><span class="mut">il s'importe tout de suite</span>
        <span class="mut">ou</span><label class="btn" style="cursor:pointer">Choisir un fichier<input type="file" id="csvFile" accept=".csv,.tsv,.txt,text/csv" hidden></label>
        <span id="csvName" class="mut"></span></div>
      <div class="row-actions" style="margin-top:10px"><button class="btn pri" id="csvGo">Importer le fichier choisi</button></div>
      <div id="csvOut" class="sub" style="margin-top:8px"></div></div>
    <div class="card" style="max-width:800px"><div style="display:flex;gap:12px;align-items:center;margin-bottom:6px">${GLOGO}<div><h3 style="font-size:17px;margin:0">Google Ads · connexion automatique <span class="pill">avancé</span> ${gstep === 4 ? '<span class="pill g">connecté</span>' : ''}</h3><p class="sub" style="margin:0">Optionnel : demande une configuration Google Cloud (voir le README)</p></div></div>
      <div class="stepper">${GSTEPS.map((l, i) => `<div class="s ${i + 1 === gstep ? 'on' : i + 1 < gstep ? 'ok' : ''}"><i>${i + 1 < gstep ? '✓' : i + 1}</i>${l}</div>`).join('<div class="ln"></div>')}</div>
      <div id="gbody"></div></div>`;
  // Import d'un export Google Ads : fichier glissé-déposé (import immédiat) ou choisi puis bouton « Importer »
  let csvSel = null;
  const setCsv = (f) => { csvSel = f; $('#csvName').textContent = f ? '📄 ' + f.name : ''; };
  $('#csvFile').onchange = (e) => setCsv(e.target.files[0] || null);
  const dz = $('#csvDrop');
  ['dragenter', 'dragover'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.toggle('over', false); }));
  dz.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (f) { setCsv(f); runCsv(); } });
  const runCsv = async () => {
    const out = $('#csvOut'), file = csvSel || $('#csvFile').files[0], btn = $('#csvGo');
    if (!file) { out.innerHTML = '<span class="neg">Glisse d\'abord le fichier téléchargé depuis Google Ads (ou choisis-le).</span>'; return; }
    btn.disabled = true; out.textContent = 'Import de « ' + file.name + ' »…';
    try {
      const buf = await file.arrayBuffer(), u = new Uint8Array(buf);
      const enc = u[0] === 0xFF && u[1] === 0xFE ? 'utf-16le' : u[0] === 0xFE && u[1] === 0xFF ? 'utf-16be' : 'utf-8';   // « Excel .csv » de Google Ads = UTF-16
      const r = await api(`/shops/${s.id}/google/import-csv`, 'POST', { csv: new TextDecoder(enc).decode(buf) });
      const d = (x) => parseISO(x).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
      out.innerHTML = `<span class="pos">✓ ${r.days} jour${r.days > 1 ? 's' : ''} importé${r.days > 1 ? 's' : ''} (${d(r.from)} → ${d(r.to)})</span> · dépenses <b>${money(r.cost, 2)}</b>${r.hasImpressions ? ` · ${num2(r.impressions)} impressions` : ''}${r.hasClicks ? ` · ${num2(r.clicks)} clics` : ''}
        ${!r.hasImpressions || !r.hasClicks ? '<br>ℹ️ Colonnes manquantes (' + [!r.hasImpressions && 'Impr.', !r.hasClicks && 'Clics'].filter(Boolean).join(', ') + ') : ajoute-les dans Google Ads pour avoir CPM, CTR et CPC.' : ''}
        ${r.keptManual ? `<br>⚠ ${r.keptManual} jour${r.keptManual > 1 ? 's avaient' : ' avait'} déjà une pub saisie à la main (conservée, elle s'ajoute). Si c'était la même pub Google, supprime-la pour éviter un double compte.` : ''}
        <br><a href="#" class="lnk" id="csvSee">Voir dans la Vue d'ensemble</a>`;
      $('#csvSee').onclick = (ev) => { ev.preventDefault(); state.range = { from: r.from, to: r.to, preset: 'Personnalisé' }; saveRange(); state.view = 'overview'; render(); };
      state.shops = await api('/shops');
    } catch (er) { out.innerHTML = `<span class="neg">${esc(er.message)}</span>`; }
    btn.disabled = false;
  };
  $('#csvGo').onclick = runCsv;
  $$('#shmode button').forEach((x) => x.onclick = () => { state.shMode = x.dataset.m; renderView(); });
  $('#sf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target; $('#se').textContent = '';
    const body = { shopifyDomain: f.d.value };
    if (shMode === 'dev') {
      if (!f.cid.value || (!f.cs.value && !s.shopifyConnected)) { $('#se').textContent = 'Renseigne le Client ID et le Client secret.'; return; }
      body.shopifyClientId = f.cid.value; if (f.cs.value) body.shopifyClientSecret = f.cs.value;
    } else if (f.t.value) body.shopifyToken = f.t.value;
    const btn = f.querySelector('.pri'); btn.disabled = true; btn.textContent = 'Import en cours…';
    try {
      await api(`/shops/${s.id}`, 'PATCH', body);
      const x = await api(`/shops/${s.id}/sync`, 'POST', { days: 180 }); state.shops = await api('/shops');
      if (x.errors.length) { $('#se').textContent = x.errors.join(' · '); btn.disabled = false; btn.textContent = 'Réessayer'; } else { state.view = 'overview'; render(); }
    } catch (er) { $('#se').textContent = er.message; btn.disabled = false; btn.textContent = 'Réessayer'; }
  };
  $('#sd')?.addEventListener('click', async () => { await api(`/shops/${s.id}`, 'PATCH', { disconnectShopify: true }); state.shops = await api('/shops'); renderView(); });
  googleStep(gstep, s);
};

async function googleStep(step, s) {
  const b = $('#gbody'), patch = async (body) => { await api(`/shops/${s.id}`, 'PATCH', body); state.shops = await api('/shops'); renderView(); };
  if (step === 1) {
    const ok = state.me.googleConfigured;
    b.innerHTML = `<div class="perm"><div><i>✓</i><span>L'app n'envoie que des requêtes de <b>lecture</b> (coût, impressions, clics) et ne modifie jamais tes campagnes.</span></div>
      <div><i>✓</i><span>Pour une garantie technique totale, connecte un utilisateur Google Ads au rôle <b>« Lecture seule »</b> (Administration → Accès et sécurité).</span></div>
      <div><i>✓</i><span>Tu peux déconnecter à tout moment.</span></div></div>
      ${ok ? '' : '<div class="warnbox">Le serveur n\'a pas encore les identifiants Google (ID client + secret OAuth Google Cloud, voir le README). En attendant, saisis tes dépenses à la main dans « Suivi quotidien ».</div>'}
      <button class="gbtn" id="gAuth" ${ok ? '' : 'disabled'}>${GLOGO.replace('width="34" height="34"', 'width="18" height="18"')}Se connecter avec Google</button>
      <div class="note">ⓘ Tu es redirigé vers Google pour autoriser l'accès, puis ramené ici automatiquement. Aucun identifiant à copier.</div>`;
    $('#gAuth').onclick = () => { location.href = `/api/shops/${s.id}/google/connect`; };
  } else if (step === 2) {
    b.innerHTML = '<p class="mut">Recherche de tes comptes publicitaires…</p>';
    try {
      const accs = await api(`/shops/${s.id}/google/accounts`); let pick = null;
      b.innerHTML = `<p class="mut" style="margin-top:0">Compte Google autorisé. Choisis le compte publicitaire de <b style="color:var(--ink)">cette boutique</b> :</p>
        <div style="display:grid;gap:8px" id="al">${accs.map((a, i) => `<div class="acc" data-i="${i}"><div class="rd"></div><div class="sp"><b>${esc(a.name)}</b><small>ID ${fmtId(a.id)} · ${esc(a.currency || '')}${a.via ? ' · via ' + esc(a.via) : ''}</small></div></div>`).join('') || '<div class="empty"><div><b>Aucun compte publicitaire accessible</b>Ce compte Google n\'a accès à aucun compte Google Ads actif.</div></div>'}</div>
        <div class="row-actions" style="margin-top:14px"><button class="btn ghost" id="gOther">Utiliser un autre compte Google</button><span class="sp" style="flex:1"></span><button class="btn pri" id="gNext" disabled>Continuer</button></div>`;
      $$('.acc', b).forEach((el) => el.onclick = () => { pick = accs[+el.dataset.i]; $$('.acc', b).forEach((x) => x.classList.toggle('sel', x === el)); $('#gNext').disabled = false; });
      $('#gNext').onclick = () => patch({ gadsCustomerId: pick.id, gadsLoginCustomerId: pick.loginCustomerId || '' });
      $('#gOther').onclick = () => patch({ disconnectGoogle: true });
    } catch (e) {
      b.innerHTML = `<div class="err">${esc(e.message)}</div><div class="row-actions"><button class="btn" id="gRetry">Réessayer</button><button class="btn ghost" id="gOther">Se déconnecter de Google</button></div>`;
      $('#gRetry').onclick = () => renderView(); $('#gOther').onclick = () => patch({ disconnectGoogle: true });
    }
  } else if (step === 3) {
    let days = 90;
    b.innerHTML = `<p style="margin-top:0">Compte <b>${fmtId(s.gadsCustomerId)}</b>. Quelle période d'historique importer ?</p>
      <div class="seg" id="seg">${[[30, '30 jours'], [90, '90 jours'], [180, '6 mois'], [365, '12 mois']].map(([d, l]) => `<button type="button" data-d="${d}" class="${d === days ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="note">ⓘ Ensuite la synchro se fait toute seule toutes les 6 h. Les jours saisis à la main ne sont jamais écrasés.</div><div class="err" id="ge"></div>
      <div class="row-actions" style="margin-top:14px"><button class="btn ghost" id="gBack">Changer de compte</button><span style="flex:1"></span><button class="btn pri" id="gGo">Importer</button></div>`;
    $$('#seg button').forEach((x) => x.onclick = () => { days = +x.dataset.d; $$('#seg button').forEach((y) => y.classList.toggle('on', y === x)); });
    $('#gBack').onclick = () => patch({ gadsCustomerId: '', gadsLoginCustomerId: '' });
    $('#gGo').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = 'Import en cours…';
      try { const x = await api(`/shops/${s.id}/sync`, 'POST', { days }); state.shops = await api('/shops'); if (x.errors.length) { $('#ge').textContent = x.errors.join(' · '); e.target.disabled = false; e.target.textContent = 'Réessayer'; } else renderView(); }
      catch (er) { $('#ge').textContent = er.message; e.target.disabled = false; e.target.textContent = 'Réessayer'; }
    };
  } else {
    b.innerHTML = `<div class="status">✓ Google Ads connecté · compte ${fmtId(s.gadsCustomerId)}</div>
      <p class="sub" style="margin-top:10px">${s.lastSyncAt ? 'Dernière synchro : ' + new Date(s.lastSyncAt).toLocaleString('fr-FR') : ''}${s.lastSyncError ? `<br><span class="err">${esc(s.lastSyncError)}</span>` : ''}</p>
      <div class="row-actions"><button class="btn" id="gSync">Synchroniser maintenant</button><button class="btn ghost" id="gChg">Changer de compte</button><span style="flex:1"></span><button class="btn ghost" id="gOff" style="color:var(--bad)">Déconnecter</button></div>`;
    $('#gSync').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Synchronisation…'; try { await api(`/shops/${s.id}/sync`, 'POST', {}); } catch { /* affiché via lastSyncError */ } state.shops = await api('/shops'); renderView(); };
    $('#gChg').onclick = () => patch({ gadsCustomerId: '', gadsLoginCustomerId: '' });
    $('#gOff').onclick = () => confirm('Déconnecter Google Ads ? Les données déjà importées sont conservées.') && patch({ disconnectGoogle: true });
  }
}

VIEWS.settings = async (v) => {
  const s = shop(), val = (n) => (n ? n : '');
  v.innerHTML = `<div class="card cardgap" style="max-width:800px"><h3>Hypothèses de calcul</h3><p class="sub">Rien n'est imposé : un champ vide vaut 0 et la ligne correspondante n'est pas calculée. La devise (${esc(s.currency)}) vient de Shopify.</p>
    <form id="rf"><div class="frow"><label class="f">Nom<input name="name" value="${esc(s.name)}"></label></div>
    <div class="frow"><label class="f">Frais de paiement (%)<input name="feePct" type="number" step="0.01" min="0" max="100" value="${val(s.feePct)}" placeholder="non défini"></label>
    <label class="f">Frais fixes / commande<input name="feeFixed" type="number" step="0.01" min="0" value="${val(s.feeFixed)}" placeholder="non défini"></label>
    <label class="f">Livraison / commande (ajoutée au produit)<input name="shippingCost" type="number" step="0.01" min="0" value="${val(s.shippingCost)}" placeholder="non défini"></label></div>
    <div class="frow"><label class="f">Coût produit par défaut (% du prix)<input name="defaultCogsPct" type="number" step="0.1" min="0" max="100" value="${val(s.defaultCogsPct)}" placeholder="non défini"></label>
    <label class="f">Taux de TVA (%)<input name="vatRate" type="number" step="0.1" min="0" max="100" value="${val(s.vatRate)}" placeholder="non défini"></label>
    <label class="f">Taux d'IS (%)<input name="taxRate" type="number" step="0.1" min="0" max="100" value="${val(s.taxRate)}" placeholder="non défini"></label></div>
    <div class="frow"><label class="f">Devise de tes coûts fournisseur (onglet Produits)<select name="costCur"><option value="eur" ${s.costUsdPerEur > 0 ? '' : 'selected'}>${esc(s.currency)} (comme ta boutique)</option><option value="usd" ${s.costUsdPerEur > 0 ? 'selected' : ''}>Dollars US ($)</option></select></label>
    <label class="f" id="fxWrap" style="${s.costUsdPerEur > 0 ? '' : 'display:none'}">Taux de change : 1 € = … $<input name="fx" type="number" step="0.0001" min="0.3" max="5" value="${val(s.costUsdPerEur)}" placeholder="ex. 1,15"></label></div>
    <p class="sub">Si tu paies ton fournisseur en dollars, saisis tes coûts en $ dans l'onglet Produits : l'app les convertit en € avec ce taux. Pour le taux réel, divise le montant en $ d'un de tes paiements par le montant en € débité sur ton compte (il inclut les frais de change). Le coût « par article » de Shopify et le pourcentage par défaut ne sont pas convertis.</p>
    <div class="err" id="re"></div><button class="btn pri">Enregistrer</button></form></div>
    <div class="card" style="max-width:800px"><h3>Zone sensible</h3><p class="sub">Supprime cette boutique et toutes ses données de cette app (ta boutique Shopify n'est pas touchée).</p><button class="btn" id="del" style="color:var(--bad)">Supprimer cette boutique</button></div>`;
  $('#rf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, n = (k) => f[k].value === '' ? 0 : f[k].value;
    const fx = f.costCur.value === 'usd' ? Number(String(f.fx.value).replace(',', '.')) : 0;
    if (f.costCur.value === 'usd' && !(fx >= 0.3 && fx <= 5)) { $('#re').textContent = 'Indique le taux de change (par exemple 1,15 pour 1 € = 1,15 $).'; return; }
    try { await api(`/shops/${s.id}`, 'PATCH', { name: f.name.value, feePct: n('feePct'), feeFixed: n('feeFixed'), shippingCost: n('shippingCost'), defaultCogsPct: n('defaultCogsPct'), vatRate: n('vatRate'), taxRate: n('taxRate'), costUsdPerEur: fx });
      state.shops = await api('/shops'); state.view = 'overview'; render(); } catch (er) { $('#re').textContent = er.message; }
  };
  $('#rf [name=costCur]').onchange = (e) => { $('#fxWrap').style.display = e.target.value === 'usd' ? '' : 'none'; };
  $('#del').onclick = async () => { if (confirm('Supprimer définitivement cette boutique et ses données ?')) { await api(`/shops/${s.id}`, 'DELETE'); state.shopId = null; boot(); } };
};

/* Un fichier lâché à côté de la zone de dépôt ne doit pas faire quitter l'app (le navigateur l'ouvrirait sinon) */
['dragover', 'drop'].forEach((t) => window.addEventListener(t, (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); }));

/* Mise à jour automatique de l'écran chaque minute (le serveur synchronise Shopify en arrière-plan) */
setInterval(async () => {
  if (!state.me || document.hidden || !$('#view')) return;
  if (!(state.shopId === 'all' || ['overview', 'daily'].includes(state.view))) return;
  if ($('#pop')?.classList.contains('open') || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  try { state.shops = await api('/shops'); await renderView(true); } catch { /* réessaie à la minute suivante */ }
}, 60000);

boot();
