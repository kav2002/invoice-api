const express = require('express');
const { rateLimit } = require('express-rate-limit');
const createInvoiceController = require('../controllers/invoiceController');
const { validate, requireJson } = require('../middleware/validate');
const { invoiceSchema, listQuerySchema } = require('../validators/invoiceSchema');

function createInvoiceRouter(service, config) {
  const router = express.Router();
  const controller = createInvoiceController(service);

  // Stricter limit for the route that writes to the database.
  const createLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.createLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many invoices created. Please try again later.' } },
  });

  router.post('/preview', requireJson, validate(invoiceSchema), controller.preview);
  router.post('/', createLimiter, requireJson, validate(invoiceSchema), controller.create);
  router.get('/', validate(listQuerySchema, 'query'), controller.list);
  router.get('/:id', controller.get);

  return router;
}

module.exports = createInvoiceRouter;
