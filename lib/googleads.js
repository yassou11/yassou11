const ADS_VERSION = process.env.GOOGLE_ADS_API_VERSION || 'v21';
const SCOPE = 'https://www.googleapis.com/auth/adwords';

const cfg = () => ({
  clientId: process.env.GOOGLE_CLIENT_ID,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  devToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN,
  base: (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
});
// Le jeton développeur est facultatif : Google a fait évoluer ce mécanisme (accès rattaché au projet Google Cloud).
// S'il est renseigné dans .env, il est envoyé ; sinon l'en-tête est simplement omis.
const configured = () => { const c = cfg(); return !!(c.clientId && c.clientSecret); };

function authUrl(state) {
  const c = cfg();
  const p = new URLSearchParams({
    client_id: c.clientId, redirect_uri: c.base + '/api/google/callback', response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
}

async function tokenRequest(params) {
  const c = cfg();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error('Google OAuth : ' + (json.error_description || json.error));
  return json;
}
const exchangeCode = (code) => tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: cfg().base + '/api/google/callback' });
const refreshAccessToken = async (rt) => (await tokenRequest({ refresh_token: rt, grant_type: 'refresh_token' })).access_token;

const adsHeaders = (accessToken, loginId) => ({
  Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json',
  ...(cfg().devToken ? { 'developer-token': cfg().devToken } : {}),
  ...(loginId ? { 'login-customer-id': String(loginId) } : {}),
});

/** Requête GAQL paginée (lecture seule). */
async function gaql(accessToken, customerId, loginId, query) {
  const rows = [];
  let pageToken;
  do {
    const res = await fetch(`https://googleads.googleapis.com/${ADS_VERSION}/customers/${customerId}/googleAds:search`, {
      method: 'POST', headers: adsHeaders(accessToken, loginId), body: JSON.stringify({ query, pageToken }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error('Google Ads : ' + (json.error?.message || res.status));
    rows.push(...(json.results || []));
    pageToken = json.nextPageToken;
  } while (pageToken);
  return rows;
}

/** Dépenses quotidiennes du compte entre deux dates (YYYY-MM-DD). */
async function fetchDailySpend(refreshToken, customerId, loginCustomerId, from, to) {
  if (!/^\d{10}$/.test(customerId)) throw new Error('ID client Google Ads invalide (10 chiffres, sans tirets)');
  const accessToken = await refreshAccessToken(refreshToken);
  const rows = await gaql(accessToken, customerId, loginCustomerId,
    `SELECT segments.date, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions_value
     FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'`);
  return rows.map((r) => ({
    date: r.segments.date,
    cost: Number(r.metrics.costMicros || 0) / 1e6,
    clicks: Number(r.metrics.clicks || 0),
    impressions: Number(r.metrics.impressions || 0),
    convValue: Number(r.metrics.conversionsValue || 0),
  }));
}

/**
 * Comptes publicitaires que l'utilisateur peut choisir. Les comptes « manager » ne portent pas de dépenses :
 * on liste à la place leurs comptes enfants (avec l'ID du manager à utiliser comme login-customer-id).
 */
async function listAccounts(refreshToken) {
  const accessToken = await refreshAccessToken(refreshToken);
  const res = await fetch(`https://googleads.googleapis.com/${ADS_VERSION}/customers:listAccessibleCustomers`, { headers: adsHeaders(accessToken) });
  const json = await res.json();
  if (!res.ok) throw new Error('Google Ads : ' + (json.error?.message || res.status));
  const ids = (json.resourceNames || []).map((n) => n.split('/')[1]).slice(0, 40);
  const out = new Map();
  for (const id of ids) {
    try {
      const [r] = await gaql(accessToken, id, null, 'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.manager FROM customer LIMIT 1');
      const c = r.customer;
      if (!c.manager) { out.set(id, { id, name: c.descriptiveName || `Compte ${id}`, currency: c.currencyCode, loginCustomerId: null }); continue; }
      const kids = await gaql(accessToken, id, id, `SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager
        FROM customer_client WHERE customer_client.level = 1 AND customer_client.status = 'ENABLED'`);
      for (const k of kids) {
        const cc = k.customerClient;
        if (cc.manager || out.has(String(cc.id))) continue;
        out.set(String(cc.id), { id: String(cc.id), name: cc.descriptiveName || `Compte ${cc.id}`, currency: cc.currencyCode, loginCustomerId: id, via: c.descriptiveName || id });
      }
    } catch { /* compte inaccessible ou désactivé : ignoré */ }
  }
  return [...out.values()];
}

module.exports = { configured, authUrl, exchangeCode, fetchDailySpend, listAccounts };
