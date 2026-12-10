import { toHttpError } from '../utils/errors.js';
import { logEvents } from './logger.js';

// Unknown /api routes -> 404 JSON instead of the HTML index page.
export function apiNotFound(req, res) {
  res.status(404).json({ error: `Endpoint ${req.method} ${req.originalUrl} not found.` });
}

// The single error-handling middleware: every error leaves as { error }.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const httpError = toHttpError(err);
  if (httpError.status >= 500) {
    logEvents.emit('error', { method: req.method, url: req.originalUrl, message: err.message });
    console.error(err);
  }
  res.status(httpError.status).json({ error: httpError.message });
}
