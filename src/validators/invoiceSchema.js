/**
 * Request schemas (zod). Anything that does not match is rejected with a
 * 400 error BEFORE it reaches our business logic or the database.
 */
const { z } = require('zod');
const STATES = require('../constants/states');
const {
  MAX_ITEMS, MAX_QUANTITY, MAX_UNIT_PRICE, MAX_DISCOUNT_PERCENT,
} = require('../constants/limits');

// Plain text only: blocks < > and control characters (defence in depth against XSS).
const safeText = (max) => z.string().trim().min(1, 'is required').max(max, `must be at most ${max} characters`)
  .regex(/^[^<>\u0000-\u001f\u007f]+$/, 'must not contain < > or control characters');

const hasMax2Decimals = (v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const itemSchema = z.object({
  description: safeText(100),
  quantity: z.number().int('must be a whole number').min(1, 'must be at least 1')
    .max(MAX_QUANTITY, `must be at most ${MAX_QUANTITY}`),
  unitPrice: z.number().positive('must be greater than 0')
    .max(MAX_UNIT_PRICE, `must be at most ${MAX_UNIT_PRICE}`)
    .refine(hasMax2Decimals, 'must have at most 2 decimal places'),
}).strict();

const invoiceSchema = z.object({
  customerName: safeText(100),
  customerGstin: z.string().trim().toUpperCase().regex(GSTIN_PATTERN, 'is not a valid 15-character GSTIN').optional(),
  customerState: z.enum(STATES, { error: 'must be a valid Indian state or union territory' }),
  items: z.array(itemSchema).min(1, 'must contain at least 1 item').max(MAX_ITEMS, `must contain at most ${MAX_ITEMS} items`),
  discountPercent: z.number().min(0, 'cannot be negative')
    .max(MAX_DISCOUNT_PERCENT, `cannot exceed ${MAX_DISCOUNT_PERCENT}%`)
    .refine(hasMax2Decimals, 'must have at most 2 decimal places')
    .default(0),
}).strict(); // unknown fields are rejected, not silently ignored

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  offset: z.coerce.number().int().min(0).default(0),
});

const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/,
  'Idempotency-Key must be 8-64 characters: letters, digits, "-" or "_"');

module.exports = { invoiceSchema, listQuerySchema, idempotencyKeySchema };
