const AppError = require('../errors/AppError');

/** Turns zod issues into a clean list: [{ field: "items.0.quantity", message: "must be at least 1" }] */
function formatIssues(error) {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}

/** validate(schema, 'body' | 'query') -> replaces req[source] with the cleaned, typed data. */
const validate = (schema, source = 'body') => (req, res, next) => {
  const result = schema.safeParse(req[source] ?? {});
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', formatIssues(result.error));
  }
  req.valid = { ...(req.valid || {}), [source]: result.data };
  next();
};

/** Only accept JSON bodies on POST routes. */
const requireJson = (req, res, next) => {
  if (!req.is('application/json')) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json.');
  }
  next();
};

module.exports = { validate, requireJson, formatIssues };
