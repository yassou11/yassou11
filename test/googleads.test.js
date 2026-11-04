const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
process.env.GOOGLE_CLIENT_ID = 'cid';
process.env.GOOGLE_CLIENT_SECRET = 'csecret';
delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
const gads = require('../lib/googleads');

function stubFetch(seen) {
  global.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com')) return { ok: true, status: 200, json: async () => ({ access_token: 'at' }) };
    seen.push({ url: String(url), headers: opts.headers });
    return { ok: true, status: 200, json: async () => ({ results: [{ segments: { date: '2026-11-04' }, metrics: { costMicros: '13410000', clicks: '100', impressions: '3180', conversionsValue: 0 } }] }) };
  };
}

test('configuré avec seulement les identifiants OAuth (jeton développeur facultatif)', () => {
  assert.equal(gads.configured(), true);
});

test('sans jeton développeur : requête de lecture sans en-tête developer-token', async () => {
  const seen = [];
  stubFetch(seen);
  const rows = await gads.fetchDailySpend('rt', '1234567890', null, '2026-11-01', '2026-11-04');
  assert.equal(rows[0].cost, 13.41);
  assert.equal(seen[0].headers['developer-token'], undefined);
  assert.equal(seen[0].headers.Authorization, 'Bearer at');
});

test('avec jeton développeur : l\'en-tête est envoyé', async () => {
  process.env.GOOGLE_ADS_DEVELOPER_TOKEN = 'devtok';
  const seen = [];
  stubFetch(seen);
  await gads.fetchDailySpend('rt', '1234567890', '999', '2026-11-01', '2026-11-04');
  assert.equal(seen[0].headers['developer-token'], 'devtok');
  assert.equal(seen[0].headers['login-customer-id'], '999');
  delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
});
