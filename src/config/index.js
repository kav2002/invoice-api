/**
 * All settings come from environment variables (see .env.example).
 * Nothing secret is hard-coded in the source code.
 */
require('dotenv').config({ quiet: true });

const STATES = require('../constants/states');

const num = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value));

function buildConfig(env = process.env) {
  const isRelativePath = typeof env.DB_PATH === 'string' && /^\.[\\/]/.test(env.DB_PATH);
  const config = {
    env: env.NODE_ENV || 'development',
    port: num(env.PORT, 3000),
    dbPath: env.VERCEL && (!env.DB_PATH || isRelativePath) ? '/tmp/invoices.db' : (env.DB_PATH || './data/invoices.db'),
    gstRate: num(env.GST_RATE, 18), // percent
    trustProxy: env.VERCEL || env.RENDER ? true : env.TRUST_PROXY === 'true', // always trust proxy on Vercel/Render
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    rateLimitMax: num(env.RATE_LIMIT_MAX, 600), // requests per 15 min per IP (all routes)
    createLimitMax: num(env.CREATE_LIMIT_MAX, 30), // invoice creations per 15 min per IP
    seller: {
      name: env.SELLER_NAME || 'Test Case',
      address: env.SELLER_ADDRESS || 'Hubballi, Karnataka',
      gstin: env.SELLER_GSTIN || '29ABCDE1234F1Z5', // fictional
      state: env.SELLER_STATE || 'Karnataka',
    },
  };

  // Fail fast at start-up if the configuration is wrong.
  if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535');
  }
  if (!Number.isFinite(config.gstRate) || config.gstRate < 0 || config.gstRate > 28) {
    throw new Error('GST_RATE must be a number between 0 and 28');
  }
  if (!STATES.includes(config.seller.state)) {
    throw new Error('SELLER_STATE must be a valid Indian state or union territory');
  }
  return config;
}

module.exports = buildConfig();
module.exports.buildConfig = buildConfig;
