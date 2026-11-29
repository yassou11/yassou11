const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pw_hash TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS shops (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'EUR',
      is_demo INTEGER NOT NULL DEFAULT 0,
      shopify_domain TEXT, shopify_token TEXT,
      shopify_client_id TEXT, shopify_client_secret TEXT,   -- applis du Dev Dashboard (jeton obtenu à la demande)
      gads_customer_id TEXT, gads_login_customer_id TEXT, gads_refresh_token TEXT,
      fee_pct REAL NOT NULL DEFAULT 0,       -- aucun taux imposé : 0 = non renseigné
      fee_fixed REAL NOT NULL DEFAULT 0,
      vat_rate REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      gads_imported INTEGER NOT NULL DEFAULT 0,
      shipping_cost REAL NOT NULL DEFAULT 0,
      default_cogs_pct REAL NOT NULL DEFAULT 0,
      cost_usd_per_eur REAL NOT NULL DEFAULT 0,   -- 0 = coûts saisis dans l'app en devise de la boutique ; 1,15 = coûts saisis en dollars (1 € = 1,15 $)
      last_sync_at TEXT, last_sync_error TEXT, last_shopify_sync_at TEXT
    );
    CREATE TABLE IF NOT EXISTS orders (
      shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      order_id TEXT NOT NULL, name TEXT,
      date TEXT NOT NULL,            -- YYYY-MM-DD
      gross REAL NOT NULL,           -- total payé par le client (TTC, port inclus)
      revenue REAL NOT NULL,         -- HT, port inclus, remboursements déduits
      cash REAL NOT NULL DEFAULT 0,  -- encaissé moins remboursé (Shopify netPayment)
      cancelled INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (shop_id, order_id)
    );
    CREATE INDEX IF NOT EXISTS orders_date ON orders(shop_id, date);
    CREATE TABLE IF NOT EXISTS order_items (
      shop_id INTEGER NOT NULL, order_id TEXT NOT NULL,
      sku TEXT, title TEXT, qty INTEGER NOT NULL,
      unit_price REAL NOT NULL, unit_cost REAL,
      FOREIGN KEY (shop_id, order_id) REFERENCES orders(shop_id, order_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS items_order ON order_items(shop_id, order_id);
    CREATE TABLE IF NOT EXISTS ad_spend (
      shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      date TEXT NOT NULL, source TEXT NOT NULL,
      cost REAL NOT NULL, clicks INTEGER DEFAULT 0, impressions INTEGER DEFAULT 0, conv_value REAL DEFAULT 0,
      PRIMARY KEY (shop_id, date, source)
    );
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY,
      shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      month TEXT NOT NULL,           -- YYYY-MM
      category TEXT NOT NULL,        -- 'ads' | 'tools' | 'apps' | 'other' | 'vat' (TVA déductible)
      label TEXT NOT NULL, amount REAL NOT NULL,
      recurring INTEGER NOT NULL DEFAULT 0,  -- 1 = s'applique à chaque mois à partir de month
      unit TEXT NOT NULL DEFAULT 'amount',   -- 'amount' (montant fixe) | 'pct' (pourcentage, amount = taux)
      base TEXT NOT NULL DEFAULT 'vente'     -- base du pourcentage : 'vente' | 'cash' | 'produit'
    );
    CREATE INDEX IF NOT EXISTS expenses_month ON expenses(shop_id, month);
    CREATE TABLE IF NOT EXISTS day_notes (
      shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      date TEXT NOT NULL, note TEXT NOT NULL,
      PRIMARY KEY (shop_id, date)
    );
    CREATE TABLE IF NOT EXISTS product_tiers (          -- coût fournisseur selon la quantité commandée (par produit)
      shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      title TEXT NOT NULL, qty INTEGER NOT NULL, cost REAL NOT NULL,   -- cost = coût TOTAL pour qty pièces
      PRIMARY KEY (shop_id, title, qty)
    );
    CREATE TABLE IF NOT EXISTS product_costs (
      shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      sku TEXT NOT NULL, cost REAL NOT NULL,
      PRIMARY KEY (shop_id, sku)
    );
  `);
  // Migrations légères pour les bases créées avant ces colonnes
  for (const sql of [
    'ALTER TABLE orders ADD COLUMN cash REAL NOT NULL DEFAULT 0',
    'ALTER TABLE shops ADD COLUMN vat_rate REAL NOT NULL DEFAULT 20',
    'ALTER TABLE shops ADD COLUMN tax_rate REAL NOT NULL DEFAULT 15',
    'ALTER TABLE shops ADD COLUMN shopify_client_id TEXT',
    'ALTER TABLE shops ADD COLUMN shopify_client_secret TEXT',
    'ALTER TABLE shops ADD COLUMN gads_imported INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shops ADD COLUMN last_shopify_sync_at TEXT',
    'ALTER TABLE shops ADD COLUMN cost_usd_per_eur REAL NOT NULL DEFAULT 0',
    "ALTER TABLE expenses ADD COLUMN unit TEXT NOT NULL DEFAULT 'amount'",
    "ALTER TABLE expenses ADD COLUMN base TEXT NOT NULL DEFAULT 'vente'",
    'ALTER TABLE expenses ADD COLUMN recurring INTEGER NOT NULL DEFAULT 0',
  ]) { try { db.exec(sql); } catch { /* colonne déjà présente */ } }
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { openDb, tx };
