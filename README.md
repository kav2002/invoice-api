# Invoice API

A standalone GST invoice service built with **Node.js, Express and SQLite**. It receives line items, **calculates every total on the server** (subtotal, discount, GST, grand total, amount in words), saves the invoice and returns a clean result. A small web page (served by the same Express app) lets you build an invoice and see the server-calculated preview live.

> Assessment BE-027, Backend Development. Fictional business and synthetic data only. No real company integration.

## Features

- Server-side calculation from line items, with **18% GST** (configurable)
- **CGST + SGST** (9% + 9%) for same-state customers, **IGST** (18%) for other states
- All money handled in **whole paise** (no floating point errors)
- Request/response schemas with strict validation and one consistent error format
- Invoices stored in SQLite (invoice header + line items, saved in one transaction)
- **Idempotent create** (safe retries and double-clicks)
- Security: Helmet headers, rate limiting, body size limit, strict validation, parameterized SQL, optional CORS allow-list, secrets only in environment variables
- 52 automated tests (Jest + Supertest), about 96% statement coverage
- Clean invoice UI with live server-side preview and print / save as PDF

## Quick start

Requires Node.js 18 or newer.

```bash
git clone <your-repo-url>
cd invoice-api
npm install
cp .env.example .env      # on Windows: copy .env.example .env
npm start                 # http://localhost:3000
```

If `npm install` fails while installing `better-sqlite3`, use a current Node.js LTS version (18, 20 or 22). It ships ready-made binaries for those versions, so no C++ build tools are needed.

Run the tests:

```bash
npm test
npm run coverage
```

## Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Server port |
| `DB_PATH` | `./data/invoices.db` | SQLite file location |
| `GST_RATE` | `18` | GST percent (0 to 28) |
| `SELLER_NAME`, `SELLER_ADDRESS`, `SELLER_GSTIN`, `SELLER_STATE` | fictional values | Seller printed on invoices. `SELLER_STATE` decides CGST+SGST vs IGST |
| `CORS_ORIGINS` | empty (CORS off) | Comma-separated allowed browser origins |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy (Render, Nginx) |
| `RATE_LIMIT_MAX` | `600` | Requests per IP per 15 minutes |
| `CREATE_LIMIT_MAX` | `30` | Invoice creations per IP per 15 minutes |

`.env` is git-ignored. Only `.env.example` (no real secrets) is committed.

## API

All responses are JSON. Success: `{ "data": ... }`. Errors: `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/invoices` | Calculate and save an invoice (201) |
| `POST` | `/api/invoices/preview` | Calculate only, save nothing (200) |
| `GET` | `/api/invoices/:id` | Get one invoice (200 / 404) |
| `GET` | `/api/invoices?limit=10&offset=0` | List invoices, newest first |
| `GET` | `/api/config` | States list, GST rate and limits for the UI |
| `GET` | `/health` | Health check |

### Request schema (`POST /api/invoices`)

| Field | Type | Rules |
|---|---|---|
| `customerName` | string | required, 1 to 100 characters, no `<` `>` or control characters |
| `customerGstin` | string | optional, valid 15-character GSTIN format |
| `customerState` | string | required, a valid Indian state or union territory |
| `items` | array | 1 to 50 items |
| `items[].description` | string | required, 1 to 100 characters, same text rules |
| `items[].quantity` | integer | 1 to 10,000 |
| `items[].unitPrice` | number | greater than 0, up to 1,000,000, max 2 decimals (rupees) |
| `discountPercent` | number | optional, 0 to 50, max 2 decimals (default 0) |

Unknown fields are rejected, so a client can never send its own totals.

### Example

```bash
curl -X POST http://localhost:3000/api/invoices \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001-attempt-1" \
  -d '{
    "customerName": "Sunrise Traders",
    "customerState": "Karnataka",
    "items": [
      { "description": "Keyboard", "quantity": 2, "unitPrice": 500 },
      { "description": "Mouse", "quantity": 1, "unitPrice": 300 }
    ],
    "discountPercent": 10
  }'
```

Response (`201 Created`, shortened):

```json
{
  "data": {
    "id": 1,
    "invoiceNumber": "INV-2026-00001",
    "status": "ISSUED",
    "supplyType": "INTRA_STATE",
    "items": [
      { "description": "Keyboard", "quantity": 2, "unitPrice": 500, "lineTotal": 1000 },
      { "description": "Mouse", "quantity": 1, "unitPrice": 300, "lineTotal": 300 }
    ],
    "summary": {
      "subtotal": 1300, "discountPercent": 10, "discount": 130, "taxableAmount": 1170,
      "gstRate": 18, "cgst": 105.3, "sgst": 105.3, "igst": 0, "totalGst": 210.6,
      "grandTotal": 1380.6,
      "amountInWords": "One Thousand Three Hundred Eighty Rupees and Sixty Paise Only"
    }
  }
}
```

### Error example (`400`)

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "details": [
      { "field": "items.0.quantity", "message": "must be at least 1" },
      { "field": "items.0.unitPrice", "message": "must be greater than 0" }
    ]
  }
}
```

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid fields, query or id |
| 400 | `INVALID_JSON` | Body is not valid JSON |
| 404 | `INVOICE_NOT_FOUND` / `NOT_FOUND` | Unknown invoice or route |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Same key sent with a different body |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 10 KB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Not `application/json` |
| 422 | `INVOICE_LIMIT_EXCEEDED` | Subtotal above Rs 10 crore |
| 429 | `RATE_LIMITED` | Too many requests |
| 500 | `INTERNAL_ERROR` | Unexpected error (details are logged, never sent to the client) |

## Business rules

1. Line total = quantity x unit price. Subtotal = sum of line totals.
2. Discount = subtotal x discount percent (maximum 50%). Taxable amount = subtotal minus discount.
3. GST (18%) is charged on the **taxable amount**.
4. Customer state equals seller state: CGST (half) + SGST (half). If the GST amount is an odd number of paise, the extra paisa goes to SGST so CGST + SGST always equals total GST.
5. Customer in another state: the full GST is charged as IGST.
6. Grand total = taxable amount + GST.
7. Limits: 1 to 50 items, quantity 1 to 10,000, unit price up to Rs 10,00,000, subtotal up to Rs 10 crore.

## Repeated requests (idempotency)

Send an `Idempotency-Key` header (8 to 64 characters: letters, digits, `-`, `_`) with `POST /api/invoices`.

- Same key and same body: the **original invoice is returned** with status `200` and header `Idempotent-Replay: true`. No duplicate is created.
- Same key and a different body: `409 IDEMPOTENCY_KEY_REUSED`.
- No key: every request creates a new invoice.

The web UI sends a fresh key per invoice, so a double-click never creates two invoices.

## Security measures

| Risk | Measure |
|---|---|
| Secrets in the repository | All configuration from environment variables. `.env` is git-ignored, `.env.example` has no secrets |
| Bad or malicious input | Strict zod schemas: types, ranges, lengths, unknown fields rejected |
| SQL injection | Parameterized (prepared) statements only. Ids validated as whole numbers |
| XSS | Text fields reject `<` and `>`. The UI renders with `textContent`, never `innerHTML`. CSP header blocks inline scripts |
| Common web attacks | Helmet: CSP, `X-Content-Type-Options`, `X-Frame-Options`, HSTS, and more. `X-Powered-By` removed |
| Abuse and brute force | Rate limiting per IP, with a stricter limit on invoice creation |
| Large payloads | JSON body limited to 10 KB |
| Cross-origin access | CORS disabled unless an allow-list is configured |
| Information leaks | One error handler. Unexpected errors return a generic 500, never a stack trace |
| Money tampering | The client cannot send totals. Everything is calculated on the server |
| Duplicate submissions | Idempotency keys |

## Testing

`npm test` runs 52 tests against an in-memory database:

- **Calculation:** intra-state and inter-state GST, discount, odd-paisa rounding, float safety, limits, amount in words
- **Valid requests:** documented result, save and fetch, preview saves nothing, list and paging
- **Invalid requests:** 15 invalid inputs, boundary values on both sides of every limit, malformed JSON, wrong content type, oversize body
- **Repeated requests:** replay, conflict, no key, bad key
- **Security:** headers, rate limit, 404 format, SQL injection text

## Project structure

```
src/
  server.js              starts the server
  app.js                 builds the Express app, security middleware
  config/                reads environment variables
  constants/             business limits, list of states
  routes/                URL to controller mapping, per-route rate limit
  controllers/           read request, call service, send response
  services/
    invoiceCalculator.js pure calculation (no database)
    invoiceService.js    business logic + SQLite
    presenter.js         paise to rupees for responses
  validators/            zod schemas
  middleware/            validation, error handler
  utils/                 money helpers, amount in words
  db.js                  SQLite schema and connection
public/                  invoice UI (HTML, CSS, JS)
tests/                   Jest tests
docs/                    implementation notes
```

## Possible next steps

User login (JWT) and per-user invoices, PDF generation on the server, multiple GST slabs per item, HSN codes, and PostgreSQL for production.
