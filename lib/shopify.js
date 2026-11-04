const API_VERSION = process.env.SHOPIFY_API_VERSION || '2025-10';
const DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

const QUERY = `
query Orders($cursor: String, $q: String) {
  shop { currencyCode }
  orders(first: 50, after: $cursor, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt cancelledAt
      currentTotalPriceSet { shopMoney { amount } }
      currentTotalTaxSet { shopMoney { amount } }
      netPaymentSet { shopMoney { amount } }
      lineItems(first: 100) {
        nodes {
          sku title currentQuantity
          discountedUnitPriceSet { shopMoney { amount } }
          variant { inventoryItem { unitCost { amount } } }
        }
      }
    }
  }
}`;

async function gql(domain, token, query, variables, attempt = 0) {
  const res = await fetch(`https://${domain}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
  }).catch(() => { throw new Error(`Shopify : impossible de joindre ${domain}. Vérifie le domaine et ta connexion internet.`); });
  if (res.status === 401 || res.status === 403) throw new Error('Shopify : token refusé (vérifie les droits read_orders, read_products)');
  if (res.status === 429 && attempt < 5) { await sleep(2000 * (attempt + 1)); return gql(domain, token, query, variables, attempt + 1); }
  if (!res.ok) throw new Error(`Shopify HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) {
    if (json.errors.some((e) => e.extensions?.code === 'THROTTLED') && attempt < 5) {
      await sleep(2000 * (attempt + 1)); return gql(domain, token, query, variables, attempt + 1);
    }
    throw new Error('Shopify : ' + json.errors.map((e) => e.message).join('; '));
  }
  return json.data;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Applis créées dans le Dev Dashboard : pas de jeton permanent, on échange Client ID + secret contre un jeton (24 h).
 * Doc : shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant
 */
async function getAccessToken(domain, clientId, clientSecret) {
  if (!DOMAIN_RE.test(domain)) throw new Error('Domaine Shopify invalide (attendu : xxx.myshopify.com)');
  const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  }).catch(() => { throw new Error(`Shopify : impossible de joindre ${domain}. Vérifie le domaine (xxx.myshopify.com) et ta connexion internet.`); });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    const code = json.error || res.status;
    if (code === 'shop_not_permitted') throw new Error("Shopify : cette boutique n'est pas dans la même organisation que l'appli (Dev Dashboard). Vérifie que l'appli et la boutique apparaissent dans la même organisation.");
    if (code === 'invalid_client' || res.status === 401) throw new Error('Shopify : Client ID ou Client secret incorrect, ou appli non installée sur cette boutique.');
    throw new Error('Shopify : ' + (json.error_description || code));
  }
  return json.access_token;
}

/** Récupère les commandes depuis `sinceDate` (YYYY-MM-DD). */
async function fetchOrders(domain, token, sinceDate, opts = {}) {
  if (!DOMAIN_RE.test(domain)) throw new Error('Domaine Shopify invalide (attendu : xxx.myshopify.com)');
  const out = [];
  let cursor = null, currency = null;
  for (;;) {
    const data = await gql(domain, token, QUERY, {
      cursor, q: opts.updatedSince ? `updated_at:>=${opts.updatedSince}` : `created_at:>=${sinceDate}`,   // rapide : seulement ce qui a changé
    });
    currency = data.shop.currencyCode;
    for (const o of data.orders.nodes) {
      const gross = parseFloat(o.currentTotalPriceSet.shopMoney.amount);
      const tax = parseFloat(o.currentTotalTaxSet?.shopMoney.amount || 0);
      out.push({
        id: o.id, name: o.name, date: o.createdAt.slice(0, 10),
        gross, revenue: gross - tax,
        cash: o.cancelledAt ? 0 : parseFloat(o.netPaymentSet?.shopMoney.amount || 0), cancelled: o.cancelledAt ? 1 : 0,
        items: o.lineItems.nodes.filter((l) => l.currentQuantity > 0).map((l) => ({
          sku: l.sku || '', title: l.title, qty: l.currentQuantity,
          unitPrice: parseFloat(l.discountedUnitPriceSet.shopMoney.amount),
          unitCost: l.variant?.inventoryItem?.unitCost ? parseFloat(l.variant.inventoryItem.unitCost.amount) : null,
        })),
      });
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    cursor = data.orders.pageInfo.endCursor;
  }
  return { orders: out, currency };
}

module.exports = { fetchOrders, getAccessToken, DOMAIN_RE };
