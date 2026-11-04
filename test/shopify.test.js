const test = require('node:test');
const assert = require('node:assert');
process.env.APP_SECRET = 'test';
const { getAccessToken } = require('../lib/shopify');

const fakeFetch = (status, body, spy) => async (url, opts) => {
  if (spy) { spy.url = url; spy.body = String(opts.body); spy.method = opts.method; }
  return { ok: status < 400, status, json: async () => body };
};

test('échange Client ID + secret contre un jeton (client credentials)', async () => {
  const spy = {};
  global.fetch = fakeFetch(200, { access_token: 'shpat_abc', expires_in: 86399 }, spy);
  const t = await getAccessToken('oh-ma-veilleuse.myshopify.com', 'cid', 'csecret');
  assert.equal(t, 'shpat_abc');
  assert.equal(spy.url, 'https://oh-ma-veilleuse.myshopify.com/admin/oauth/access_token');
  assert.equal(spy.method, 'POST');
  assert.match(spy.body, /grant_type=client_credentials/);
  assert.match(spy.body, /client_id=cid/);
});

test('messages clairs : mauvaise organisation et mauvais identifiants', async () => {
  global.fetch = fakeFetch(400, { error: 'shop_not_permitted' });
  await assert.rejects(getAccessToken('a.myshopify.com', 'c', 's'), /même organisation/);
  global.fetch = fakeFetch(401, { error: 'invalid_client' });
  await assert.rejects(getAccessToken('a.myshopify.com', 'c', 's'), /Client ID ou Client secret incorrect/);
});

test('refuse un domaine qui n\'est pas .myshopify.com (pas d\'appel réseau)', async () => {
  global.fetch = () => { throw new Error('ne doit pas être appelé'); };
  await assert.rejects(getAccessToken('evil.example.com', 'c', 's'), /Domaine Shopify invalide/);
});
