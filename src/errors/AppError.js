/**
 * AppError = an error we EXPECT (bad input, not found, conflict...).
 * It carries an HTTP status and a stable machine-readable code, so every
 * error response in the API has the same shape.
 */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details; // optional: e.g. a list of field errors
  }
}

module.exports = AppError;
