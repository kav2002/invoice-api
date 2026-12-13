const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');

const defaultConfig = require('./config');
const STATES = require('./constants/states');
const limits = require('./constants/limits');
const InvoiceService = require('./services/invoiceService');
const createInvoiceRouter = require('./routes/invoices');
const { notFound, errorHandler } = require('./middleware/errorHandler');

/** App factory: tests pass their own in-memory database and config. */
function createApp(db, config = defaultConfig) {
  const app = express();
  const service = new InvoiceService(db, config);

  app.disable('x-powered-by'); // do not advertise the framework
  if (config.trustProxy) app.set('trust proxy', 1);

  // Security headers (CSP, X-Content-Type-Options, X-Frame-Options, HSTS, ...).
  const cspDirectives = { ...helmet.contentSecurityPolicy.getDefaultDirectives() };
  if (config.env !== 'production') cspDirectives['upgrade-insecure-requests'] = null; // plain http on localhost
  app.use(helmet({ contentSecurityPolicy: { directives: cspDirectives } }));

  // CORS is OFF unless origins are listed in CORS_ORIGINS (the UI is served from the same origin).
  if (config.corsOrigins.length) {
    app.use(cors({ origin: config.corsOrigins, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type', 'Idempotency-Key'] }));
  }

  // Basic abuse protection: limit requests per IP.
  app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.rateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } },
  }));

  app.use(express.json({ limit: '10kb' })); // reject huge bodies

  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  // Settings the UI needs (states list, GST rate, limits).
  app.get('/api/config', (req, res) => res.json({
    data: {
      gstRate: config.gstRate,
      sellerState: config.seller.state,
      states: STATES,
      limits: {
        maxItems: limits.MAX_ITEMS,
        maxQuantity: limits.MAX_QUANTITY,
        maxUnitPrice: limits.MAX_UNIT_PRICE,
        maxDiscountPercent: limits.MAX_DISCOUNT_PERCENT,
      },
    },
  }));

  app.use('/api/invoices', createInvoiceRouter(service, config));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = createApp;
