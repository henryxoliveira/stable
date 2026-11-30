/**
 * Brute-force protection for login and registration.
 * NOTE: the counter is in memory per Cloud Run instance (see README "Known limitations").
 */
import { rateLimit } from 'express-rate-limit';
import { config } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: config.isTest ? 1000 : 10, // per IP per window
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) =>
    next(new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes.')),
});

/** AI lease summaries allowed per student per hour (each one costs money). */
export const LEASE_SUMMARIES_PER_HOUR = 5;

/**
 * Rate limit for AI lease summaries: 5 per student per hour, counted by USER id
 * (not IP), so students sharing campus Wi-Fi don't use up each other's limit.
 * Mounted BEFORE the upload middleware, so an over-limit request is refused before
 * multer reads up to 5 MB into memory. Only uploads that pass the PDF check stay
 * counted (requirePdf sets req.leaseCounted): a missing, too-large, or non-PDF file
 * is un-counted when its response finishes. An upload that reached the AI stays
 * counted even if the AI's reply is rejected, so retries can't skip the limit.
 * createApp() makes one per app; read it through `leaseSummaryLimit` below.
 * NOTE: the counter is in memory per Cloud Run instance (README "Known limitations").
 */
export function createLeaseSummaryLimiter() {
  return rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    limit: LEASE_SUMMARIES_PER_HOUR,
    keyGenerator: (req) => `user:${req.user.id}`,
    // "Failed" here means "refused before the PDF check passed": those don't count.
    skipFailedRequests: true,
    requestWasSuccessful: (req) => req.leaseCounted === true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res, next) =>
      next(
        new HttpError(
          429,
          'RATE_LIMITED',
          `You can summarize up to ${LEASE_SUMMARIES_PER_HOUR} leases per hour. Please try again later.`,
        ),
      ),
  });
}

/** Route middleware that uses this app's own limiter (see createApp). */
export function leaseSummaryLimit(req, res, next) {
  return req.app.locals.leaseSummaryLimiter(req, res, next);
}
