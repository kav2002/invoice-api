const fs = require('fs');
const path = require('path');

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

function bindWasmParams(args) {
  if (args.length === 0) return undefined;
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && !Buffer.isBuffer(args[0])) {
    const bound = {};
    for (const [k, v] of Object.entries(args[0])) {
      const key = k.startsWith('@') || k.startsWith(':') || k.startsWith('$') ? k : `@${k}`;
      bound[key] = v;
    }
    return bound;
  }
  return args;
}

/**
 * Wraps node-sqlite3-wasm with the subset of the better-sqlite3 API used by
 * this app, so serverless environments (Vercel) run without native C++ addons.
 */
function openWasmDb(dbPath) {
  const { Database: WasmDatabase } = require('node-sqlite3-wasm');
  // Ensure serverless file tracers (e.g. @vercel/nft) include the .wasm asset.
  void path.join(path.dirname(require.resolve('node-sqlite3-wasm')), 'node-sqlite3-wasm.wasm');
  let raw;
  try {
    raw = new WasmDatabase(dbPath);
  } catch (err) {
    if (dbPath !== ':memory:') {
      raw = new WasmDatabase(':memory:');
    } else {
      throw err;
    }
  }
  return {
    pragma(setting) {
      raw.exec(`PRAGMA ${setting}`);
    },
    exec(sql) {
      raw.exec(sql);
    },
    prepare(sql) {
      const stmt = raw.prepare(sql);
      return {
        run: (...args) => stmt.run(bindWasmParams(args)),
        get: (...args) => stmt.get(bindWasmParams(args)) ?? undefined,
        all: (...args) => stmt.all(bindWasmParams(args)),
      };
    },
    transaction(fn) {
      return (...args) => {
        raw.exec('BEGIN');
        try {
          const result = fn(...args);
          raw.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            raw.exec('ROLLBACK');
          } catch {
            // ignore rollback error if transaction already closed
          }
          throw err;
        }
      };
    },
    close() {
      raw.close();
    },
  };
}

function openDatabase(dbPath, useWasm = Boolean(process.env.VERCEL)) {
  if (!useWasm) {
    try {
      const NativeDatabase = require('better-sqlite3');
      return new NativeDatabase(dbPath);
    } catch {
      return openWasmDb(dbPath);
    }
  }
  return openWasmDb(dbPath);
}

/** Opens (or creates) the SQLite database and makes sure the tables exist. */
function createDb(dbPath, options = {}) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = openDatabase(dbPath, options.useWasm);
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
