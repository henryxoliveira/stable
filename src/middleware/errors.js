/**
 * 404 and central error handling. Registered last in app.js.
 *
 * API/JSON requests always get `{ error: { code, message } }` (plus `details`
 * for validation errors). HTML requests get an error page. Stack traces are
 * never sent to the client in production.
 *
 * Server logs: outside production, the full error is logged (stack and all) to make
 * debugging easy. In production only a short summary is logged (see errorLogEntry),
 * because a full Prisma error can contain query values such as email addresses.
 */
import { config } from '../config/env.js';
import { HttpError, notFound } from '../utils/httpError.js';
import { wantsJson } from '../utils/request.js';

export function notFoundHandler(req, res, next) {
  next(notFound(`No route for ${req.method} ${req.path}`));
}

/**
 * The production log line for an unexpected error: its name, code, and message, and
 * the route. The route is the matched pattern (e.g. "POST /leases/:id/delete"), so ids
 * and query strings aren't logged; unmatched requests fall back to the path.
 * Prisma errors (name starts with "Prisma") leave out the message too, because it can
 * contain query values; their code (e.g. P2002) says what went wrong.
 * @returns {{ name: string, code?: string, message?: string, route: string }}
 */
export function errorLogEntry(err, req) {
  const route = req.route ? `${req.baseUrl}${req.route.path}` : req.path;
  const name = err?.name ?? 'Error';
  const entry = { name, code: err?.code, route: `${req.method} ${route}` };
  if (!String(name).startsWith('Prisma')) entry.message = err?.message ?? String(err);
  return entry;
}

// Express recognizes error handlers by their 4 arguments, so `next` must stay
// even though it is unused.
export function errorHandler(err, req, res, next) {
  const isKnown = err instanceof HttpError;
  const status = isKnown ? err.status : 500;
  const code = isKnown ? err.code : 'INTERNAL_ERROR';
  const message = isKnown ? err.message : 'Something went wrong.';

  if (!isKnown && !config.isTest) {
    console.error(config.isProduction ? errorLogEntry(err, req) : err);
  }

  if (wantsJson(req)) {
    const body = { error: { code, message } };
    if (isKnown && err.details) body.error.details = err.details;
    if (!isKnown && !config.isProduction) body.error.stack = err.stack;
    return res.status(status).json(body);
  }
  res.status(status).render('errors/error', {
    status,
    message,
    stack: !isKnown && !config.isProduction ? err.stack : null,
  });
}
