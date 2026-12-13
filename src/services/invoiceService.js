/**
 * Business logic + database access for invoices.
 * Controllers call this class; this class calls the calculator and SQLite.
 */
const crypto = require('crypto');
const AppError = require('../errors/AppError');
const { calculateInvoice } = require('./invoiceCalculator');
const { presentInvoice } = require('./presenter');

class InvoiceService {
  constructor(db, config) {
    this.db = db;
    this.config = config;

    // Prepared statements: SQL is fixed and values are passed separately (?),
    // so user input can never change the SQL itself -> no SQL injection.
    this.insertInvoice = db.prepare(`
      INSERT INTO invoices (customer_name, customer_gstin, customer_state, seller_state, supply_type,
        gst_rate, discount_percent, subtotal_paise, discount_paise, taxable_paise,
        cgst_paise, sgst_paise, igst_paise, total_paise, idempotency_key, request_hash)
      VALUES (@customerName, @customerGstin, @customerState, @sellerState, @supplyType,
        @gstRate, @discountPercent, @subtotalPaise, @discountPaise, @taxablePaise,
        @cgstPaise, @sgstPaise, @igstPaise, @totalPaise, @idempotencyKey, @requestHash)`);
    this.setNumber = db.prepare('UPDATE invoices SET invoice_number = ? WHERE id = ?');
    this.insertItem = db.prepare(`
      INSERT INTO invoice_items (invoice_id, description, quantity, unit_price_paise, line_total_paise)
      VALUES (?, ?, ?, ?, ?)`);
    this.findById = db.prepare('SELECT * FROM invoices WHERE id = ?');
    this.findItems = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id');
    this.findByKey = db.prepare('SELECT id, request_hash FROM invoices WHERE idempotency_key = ?');
    this.listInvoices = db.prepare(`
      SELECT id, invoice_number, customer_name, total_paise, created_at
      FROM invoices ORDER BY id DESC LIMIT ? OFFSET ?`);
    this.countInvoices = db.prepare('SELECT COUNT(*) AS count FROM invoices');

    this.createTransaction = db.transaction((input, calc, key, hash) => this.createInTransaction(input, calc, key, hash));
  }

  calculate(input) {
    return calculateInvoice(input, { sellerState: this.config.seller.state, gstRate: this.config.gstRate });
  }

  /** Calculate only. Nothing is saved. Used by the live preview in the UI. */
  preview(input) {
    const calc = this.calculate(input);
    return presentInvoice({ customer: this.customerOf(input), calc }, this.config.seller);
  }

  /**
   * Calculate and save.
   * Idempotency: if the client sends the same Idempotency-Key again with the same body,
   * we return the invoice we already created instead of creating a duplicate.
   * Same key with a DIFFERENT body is a client bug -> 409 Conflict.
   */
  create(input, idempotencyKey) {
    const calc = this.calculate(input);
    const requestHash = crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const { id, replay } = this.createTransaction(input, calc, idempotencyKey || null, requestHash);
    return { invoice: this.getById(id), replay };
  }

  createInTransaction(input, calc, key, hash) {
    if (key) {
      const existing = this.findByKey.get(key);
      if (existing) {
        if (existing.request_hash !== hash) {
          throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used with a different request body.');
        }
        return { id: existing.id, replay: true };
      }
    }

    const result = this.insertInvoice.run({
      customerName: input.customerName,
      customerGstin: input.customerGstin || null,
      customerState: input.customerState,
      sellerState: this.config.seller.state,
      supplyType: calc.supplyType,
      gstRate: calc.gstRate,
      discountPercent: calc.discountPercent,
      subtotalPaise: calc.subtotalPaise,
      discountPaise: calc.discountPaise,
      taxablePaise: calc.taxablePaise,
      cgstPaise: calc.cgstPaise,
      sgstPaise: calc.sgstPaise,
      igstPaise: calc.igstPaise,
      totalPaise: calc.totalPaise,
      idempotencyKey: key,
      requestHash: hash,
    });
    const id = Number(result.lastInsertRowid);
    this.setNumber.run(`INV-${new Date().getUTCFullYear()}-${String(id).padStart(5, '0')}`, id);
    calc.lines.forEach((line) => {
      this.insertItem.run(id, line.description, line.quantity, line.unitPricePaise, line.lineTotalPaise);
    });
    return { id, replay: false };
  }

  getById(id) {
    const row = this.findById.get(id);
    if (!row) throw new AppError(404, 'INVOICE_NOT_FOUND', `Invoice ${id} was not found.`);
    const lines = this.findItems.all(id).map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitPricePaise: item.unit_price_paise,
      lineTotalPaise: item.line_total_paise,
    }));
    const calc = {
      lines,
      subtotalPaise: row.subtotal_paise,
      discountPercent: row.discount_percent,
      discountPaise: row.discount_paise,
      taxablePaise: row.taxable_paise,
      gstRate: row.gst_rate,
      cgstPaise: row.cgst_paise,
      sgstPaise: row.sgst_paise,
      igstPaise: row.igst_paise,
      gstTotalPaise: row.cgst_paise + row.sgst_paise + row.igst_paise,
      totalPaise: row.total_paise,
      supplyType: row.supply_type,
    };
    return presentInvoice({
      id: row.id,
      invoiceNumber: row.invoice_number,
      issuedAt: row.created_at,
      customer: { name: row.customer_name, gstin: row.customer_gstin, state: row.customer_state },
      calc,
    }, this.config.seller);
  }

  list({ limit, offset }) {
    const data = this.listInvoices.all(limit, offset).map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      customerName: row.customer_name,
      grandTotal: row.total_paise / 100,
      issuedAt: row.created_at,
    }));
    return { data, meta: { limit, offset, total: this.countInvoices.get().count } };
  }

  customerOf(input) {
    return { name: input.customerName, gstin: input.customerGstin || null, state: input.customerState };
  }
}

module.exports = InvoiceService;
