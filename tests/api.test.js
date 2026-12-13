process.env.NODE_ENV = 'test';
const request = require('supertest');
const { createDb } = require('../src/db');
const createApp = require('../src/app');
const { buildConfig } = require('../src/config');

const config = buildConfig({ NODE_ENV: 'test', RATE_LIMIT_MAX: '10000', CREATE_LIMIT_MAX: '10000' });

const validBody = () => ({
  customerName: 'Test Customer',
  customerState: 'Karnataka',
  items: [
    { description: 'Keyboard', quantity: 2, unitPrice: 500 },
    { description: 'Mouse', quantity: 1, unitPrice: 300 },
  ],
  discountPercent: 10,
});

let app;
let db;
beforeEach(() => {
  db = createDb(':memory:'); // fresh empty database for every test
  app = createApp(db, config);
});
afterEach(() => db.close());

describe('POST /api/invoices: valid request', () => {
  test('returns 201 with the documented result and saves the invoice', async () => {
    const res = await request(app).post('/api/invoices').send(validBody());
    expect(res.status).toBe(201);
    expect(res.headers.location).toMatch(/^\/api\/invoices\/\d+$/);
    const inv = res.body.data;
    expect(inv.invoiceNumber).toMatch(/^INV-\d{4}-\d{5}$/);
    expect(inv.status).toBe('ISSUED');
    expect(inv.summary).toMatchObject({
      subtotal: 1300, discount: 130, taxableAmount: 1170, gstRate: 18,
      cgst: 105.3, sgst: 105.3, igst: 0, totalGst: 210.6, grandTotal: 1380.6,
    });
    expect(inv.summary.amountInWords).toBe('One Thousand Three Hundred Eighty Rupees and Sixty Paise Only');
    expect(inv.items[0]).toEqual({ description: 'Keyboard', quantity: 2, unitPrice: 500, lineTotal: 1000 });
  });

  test('inter-state customer gets IGST instead of CGST + SGST', async () => {
    const res = await request(app).post('/api/invoices').send({ ...validBody(), customerState: 'Maharashtra' });
    expect(res.status).toBe(201);
    expect(res.body.data.summary).toMatchObject({ cgst: 0, sgst: 0, igst: 210.6, grandTotal: 1380.6 });
  });

  test('the client cannot influence totals: unknown fields are rejected', async () => {
    const res = await request(app).post('/api/invoices').send({ ...validBody(), grandTotal: 1 });
    expect(res.status).toBe(400);
  });

  test('the saved invoice can be fetched and matches', async () => {
    const created = await request(app).post('/api/invoices').send(validBody());
    const res = await request(app).get(`/api/invoices/${created.body.data.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(created.body.data);
  });

  test('preview calculates but saves nothing', async () => {
    const res = await request(app).post('/api/invoices/preview').send(validBody());
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('DRAFT');
    expect(res.body.data.summary.grandTotal).toBe(1380.6);
    const list = await request(app).get('/api/invoices');
    expect(list.body.meta.total).toBe(0);
  });

  test('list returns newest first with paging info', async () => {
    await request(app).post('/api/invoices').send(validBody());
    await request(app).post('/api/invoices').send({ ...validBody(), customerName: 'Second' });
    const res = await request(app).get('/api/invoices?limit=1');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].customerName).toBe('Second');
    expect(res.body.meta).toEqual({ limit: 1, offset: 0, total: 2 });
  });
});

describe('POST /api/invoices: invalid requests return a controlled, consistent error', () => {
  const cases = [
    ['empty items list', (b) => { b.items = []; }, 'items'],
    ['missing customer name', (b) => { delete b.customerName; }, 'customerName'],
    ['quantity 0', (b) => { b.items[0].quantity = 0; }, 'items.0.quantity'],
    ['fractional quantity', (b) => { b.items[0].quantity = 1.5; }, 'items.0.quantity'],
    ['quantity above the maximum (boundary: 10001)', (b) => { b.items[0].quantity = 10001; }, 'items.0.quantity'],
    ['zero price', (b) => { b.items[0].unitPrice = 0; }, 'items.0.unitPrice'],
    ['negative price', (b) => { b.items[0].unitPrice = -5; }, 'items.0.unitPrice'],
    ['price with 3 decimals', (b) => { b.items[0].unitPrice = 10.123; }, 'items.0.unitPrice'],
    ['price as text', (b) => { b.items[0].unitPrice = '500'; }, 'items.0.unitPrice'],
    ['discount above the maximum (boundary: 50.01)', (b) => { b.discountPercent = 50.01; }, 'discountPercent'],
    ['negative discount', (b) => { b.discountPercent = -1; }, 'discountPercent'],
    ['unknown state', (b) => { b.customerState = 'Atlantis'; }, 'customerState'],
    ['invalid GSTIN', (b) => { b.customerGstin = '123'; }, 'customerGstin'],
    ['HTML in description (XSS attempt)', (b) => { b.items[0].description = '<script>alert(1)</script>'; }, 'items.0.description'],
    ['more than 50 items', (b) => { b.items = Array.from({ length: 51 }, () => ({ description: 'x', quantity: 1, unitPrice: 1 })); }, 'items'],
  ];

  test.each(cases)('%s -> 400', async (name, mutate, field) => {
    const body = validBody();
    mutate(body);
    const res = await request(app).post('/api/invoices').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.field)).toContain(field);
    expect(JSON.stringify(res.body)).not.toMatch(/stack|node_modules/);
  });

  test.each([
    ['quantity exactly 10000', (b) => { b.items[0].quantity = 10000; }],
    ['discount exactly 50', (b) => { b.discountPercent = 50; }],
    ['discount exactly 0', (b) => { b.discountPercent = 0; }],
    ['price 0.01', (b) => { b.items[0].unitPrice = 0.01; }],
    ['exactly 50 items', (b) => { b.items = Array.from({ length: 50 }, () => ({ description: 'x', quantity: 1, unitPrice: 1 })); }],
  ])('boundary that is allowed: %s -> 201', async (name, mutate) => {
    const body = validBody();
    mutate(body);
    const res = await request(app).post('/api/invoices').send(body);
    expect(res.status).toBe(201);
  });

  test('malformed JSON -> 400 INVALID_JSON', async () => {
    const res = await request(app).post('/api/invoices').set('Content-Type', 'application/json').send('{"customerName": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  test('wrong content type -> 415', async () => {
    const res = await request(app).post('/api/invoices').set('Content-Type', 'text/plain').send('hello');
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  test('body larger than 10 KB -> 413', async () => {
    const res = await request(app).post('/api/invoices').send({ ...validBody(), customerName: 'a'.repeat(20000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  test('subtotal above the business limit -> 422', async () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ description: `Item ${i}`, quantity: 10000, unitPrice: 1000000 }));
    const res = await request(app).post('/api/invoices').send({ ...validBody(), items });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVOICE_LIMIT_EXCEEDED');
  });
});

describe('GET /api/invoices/:id', () => {
  test('unknown id -> 404', async () => {
    const res = await request(app).get('/api/invoices/9999');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('INVOICE_NOT_FOUND');
  });

  test.each(['abc', '1;DROP TABLE invoices', '-1', '1.5'])('invalid id "%s" -> 400', async (id) => {
    const res = await request(app).get(`/api/invoices/${encodeURIComponent(id)}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('invalid list paging -> 400', async () => {
    const res = await request(app).get('/api/invoices?limit=1000');
    expect(res.status).toBe(400);
  });
});

describe('Repeated requests (idempotency)', () => {
  const key = 'test-key-123456';

  test('same key + same body returns the SAME invoice and creates no duplicate', async () => {
    const first = await request(app).post('/api/invoices').set('Idempotency-Key', key).send(validBody());
    const second = await request(app).post('/api/invoices').set('Idempotency-Key', key).send(validBody());
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);
    const list = await request(app).get('/api/invoices');
    expect(list.body.meta.total).toBe(1);
  });

  test('same key + different body -> 409 conflict', async () => {
    await request(app).post('/api/invoices').set('Idempotency-Key', key).send(validBody());
    const res = await request(app).post('/api/invoices').set('Idempotency-Key', key).send({ ...validBody(), customerName: 'Someone else' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  test('without a key, each request creates a new invoice (documented behaviour)', async () => {
    await request(app).post('/api/invoices').send(validBody());
    await request(app).post('/api/invoices').send(validBody());
    const list = await request(app).get('/api/invoices');
    expect(list.body.meta.total).toBe(2);
  });

  test('a badly formed key -> 400', async () => {
    const res = await request(app).post('/api/invoices').set('Idempotency-Key', 'short').send(validBody());
    expect(res.status).toBe(400);
  });
});

describe('Security', () => {
  test('sets security headers and hides the framework', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  test('rate limiter answers 429 with the standard error shape', async () => {
    const limited = createApp(createDb(':memory:'), buildConfig({ NODE_ENV: 'test', RATE_LIMIT_MAX: '3' }));
    let last;
    for (let i = 0; i < 4; i += 1) last = await request(limited).get('/health');
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });

  test('unknown routes -> 404 in the standard error shape', async () => {
    const res = await request(app).get('/api/nothing-here');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  test('SQL injection text is stored as plain text and does not break anything', async () => {
    const res = await request(app).post('/api/invoices').send({ ...validBody(), customerName: "Robert'); DROP TABLE invoices;--" });
    expect(res.status).toBe(201);
    const list = await request(app).get('/api/invoices');
    expect(list.body.meta.total).toBe(1);
  });

  test('Vercel/Render config defaults to writable /tmp db and trustProxy=true', () => {
    const vercelCfg = buildConfig({ VERCEL: '1', DB_PATH: './data/invoices.db' });
    expect(vercelCfg.dbPath).toBe('/tmp/invoices.db');
    expect(vercelCfg.trustProxy).toBe(true);
    const renderCfg = buildConfig({ RENDER: 'true' });
    expect(renderCfg.dbPath).toBe('./data/invoices.db');
    expect(renderCfg.trustProxy).toBe(true);
  });
});
