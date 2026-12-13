const fs = require('fs');
const path = require('path');

/**
 * Use static platform prebuild imports on Vercel so the serverless bundler
 * traces and packages the native .node binary automatically.
 */
function loadDatabase() {
  if (process.env.VERCEL && process.platform === 'linux') {
    try {
      if (process.arch === 'arm64') return require('better-sqlite3/linux-arm64');
      if (process.arch === 'x64') return require('better-sqlite3/linux-x64');
    } catch {
      return require('better-sqlite3');
    }
  }
  return require('better-sqlite3');
}

const Database = loadDatabase();

const SCHEMA = `
CREATE TABLE IF NOT EXISTS invoices (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number    TEXT UNIQUE,
  customer_name     TEXT NOT NULL,
  customer_gstin    TEXT,
  customer_state    TEXT NOT NULL,
  seller_state      TEXT NOT NULL,
  supply_type       TEXT NOT NULL CHECK (supply_type IN ('INTRA_STATE', 'INTER_STATE')),
  gst_rate          REAL NOT NULL,
  discount_percent  REAL NOT NULL,
  subtotal_paise    INTEGER NOT NULL,
  discount_paise    INTEGER NOT NULL,
  taxable_paise     INTEGER NOT NULL,
  cgst_paise        INTEGER NOT NULL,
  sgst_paise        INTEGER NOT NULL,
  igst_paise        INTEGER NOT NULL,
  total_paise       INTEGER NOT NULL,
  idempotency_key   TEXT UNIQUE,
  request_hash      TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id        INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description       TEXT NOT NULL,
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_paise  INTEGER NOT NULL CHECK (unit_price_paise > 0),
  line_total_paise  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_invoice ON invoice_items(invoice_id);
`;

/** Opens (or creates) the SQLite database and makes sure the tables exist. */
function createDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new Database(dbPath);
  try {
    db.pragma('journal_mode = WAL');
  } catch {
    // Ephemeral/serverless filesystems may not support WAL mode.
  }
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

module.exports = { createDb };
