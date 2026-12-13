# Implementation notes: Invoice API (BE-027)

## Approach

I treated the assignment as a small production-style service rather than a script. The brief asks to calculate invoice totals on the server from line items, so the design keeps that calculation in one pure function that is easy to test, and wraps it with validation, storage, error handling and security.

**Plan followed (three-day execution plan)**

| Day | Work done |
|---|---|
| 1 | Defined endpoints, request and response schemas, database tables, and the list of success and error cases |
| 2 | Implemented calculation, validation, storage and the repeat-request rule. Added automated tests |
| 3 | Ran success, invalid and boundary cases, wrote the README and API examples, removed secrets, built the presentation |

## Tools

- **Node.js + Express**: HTTP API
- **SQLite (better-sqlite3)**: simple file database, no setup, transactions
- **zod**: request validation
- **helmet, express-rate-limit, cors**: security
- **Jest + Supertest**: automated tests
- **Postman / curl**: manual API checks
- **Git + GitHub**: version control

## Key design decisions

1. **Money in paise.** Floating point cannot represent values like 0.1 exactly. All maths uses whole numbers of paise and rounds once per amount (half-up, integer maths only).
2. **GST rules.** 18% GST on the taxable amount (after discount). Same state as the seller: CGST 9% + SGST 9%. Different state: IGST 18%. An odd paisa goes to SGST so the split always adds up.
3. **Server owns the totals.** The schema rejects unknown fields, so a client cannot submit its own totals. The UI sends only line items and displays what the server returns, including the live preview.
4. **Business rules enforced.** Quantity 1 to 10,000, price above 0 with max 2 decimals, discount 0 to 50%, 1 to 50 items, subtotal up to Rs 10 crore (keeps integer maths exact).
5. **Consistent errors.** One error shape for every failure, with field-level details for validation errors. Stack traces never reach the client.
6. **Repeated requests (idempotency).** `Idempotency-Key` header: same key and body returns the original invoice (200, no duplicate). Same key and different body returns 409. Check-and-insert runs inside one database transaction.
7. **Layered code.** Routes, controllers, services, pure calculator, and a presenter. Each file has one job, which keeps tests simple.

## Acceptance checks and where they are met

| Check | How it is satisfied | Test |
|---|---|---|
| Valid request returns documented result | 201 with invoice, totals, amount in words | `POST /api/invoices: valid request` |
| Invalid request returns a controlled error | 400/413/415/422 in the standard error shape | `invalid requests return a controlled, consistent error` |
| Required business rule is enforced | Limits on quantity, price, discount, items, subtotal | boundary tests (both sides of every limit) |
| Repeated requests behave as documented | Idempotency-Key replay and conflict | `Repeated requests (idempotency)` |
| No secrets in the repository | `.env` ignored, `.env.example` only, no keys in code | verified before push |

## Key features

- GST invoice with CGST/SGST/IGST split and amount in words
- Live server-side preview and printable invoice in the browser
- Security: helmet, rate limiting, strict validation, parameterized SQL, CORS allow-list, body limit
- 52 automated tests, about 96% statement coverage
- Full API documentation with examples in the README
