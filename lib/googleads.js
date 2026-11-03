const ADS_VERSION = process.env.GOOGLE_ADS_API_VERSION || 'v21';
const SCOPE = 'https://www.googleapis.com/auth/adwords';

const cfg = () => ({
  clientId: process.env.GOOGLE_CLIENT_ID,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  devToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN,
  base: (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
});
const configured = () => { const c = cfg(); return !!(c.clientId && c.clientSecret && c.devToken); };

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

/** Dépenses quotidiennes du compte entre deux dates (YYYY-MM-DD). Retourne la devise du compte. */
async function fetchDailySpend(refreshToken, customerId, loginCustomerId, from, to) {
  if (!/^\d{10}$/.test(customerId)) throw new Error('ID client Google Ads invalide (10 chiffres, sans tirets)');
  const accessToken = await refreshAccessToken(refreshToken);
  const headers = {
    Authorization: `Bearer ${accessToken}`, 'developer-token': cfg().devToken, 'Content-Type': 'application/json',
  };
  if (loginCustomerId) headers['login-customer-id'] = loginCustomerId;

  const query = `SELECT segments.date, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions_value
    FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'`;
  const rows = [];
  let pageToken;
  do {
    const res = await fetch(`https://googleads.googleapis.com/${ADS_VERSION}/customers/${customerId}/googleAds:search`, {
      method: 'POST', headers, body: JSON.stringify({ query, pageToken }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error('Google Ads : ' + (json.error?.message || res.status));
    for (const r of json.results || []) {
      rows.push({
        date: r.segments.date,
        cost: Number(r.metrics.costMicros || 0) / 1e6,
        clicks: Number(r.metrics.clicks || 0),
        impressions: Number(r.metrics.impressions || 0),
        convValue: Number(r.metrics.conversionsValue || 0),
      });
    }
    pageToken = json.nextPageToken;
  } while (pageToken);
  return rows;
}

module.exports = { configured, authUrl, exchangeCode, fetchDailySpend };
