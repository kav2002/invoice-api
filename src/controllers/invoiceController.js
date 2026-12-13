const AppError = require('../errors/AppError');
const { idempotencyKeySchema } = require('../validators/invoiceSchema');
const { formatIssues } = require('../middleware/validate');

/** Controllers are thin: read the request, call the service, send the response. */
function createInvoiceController(service) {
  return {
    preview(req, res) {
      res.json({ data: service.preview(req.valid.body) });
    },

    create(req, res) {
      let key;
      const header = req.get('Idempotency-Key');
      if (header !== undefined) {
        const parsed = idempotencyKeySchema.safeParse(header);
        if (!parsed.success) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', formatIssues(parsed.error).map((i) => ({ ...i, field: 'Idempotency-Key header' })));
        }
        key = parsed.data;
      }
      const { invoice, replay } = service.create(req.valid.body, key);
      if (replay) {
        res.set('Idempotent-Replay', 'true');
        return res.status(200).json({ data: invoice });
      }
      res.set('Location', `/api/invoices/${invoice.id}`);
      return res.status(201).json({ data: invoice });
    },

    get(req, res) {
      const { id } = req.params;
      if (!/^\d{1,15}$/.test(id)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', [{ field: 'id', message: 'must be a positive whole number' }]);
      }
      res.json({ data: service.getById(Number(id)) });
    },

    list(req, res) {
      res.json(service.list(req.valid.query));
    },
  };
}

module.exports = createInvoiceController;
