/**
 * Rate limits: brute-force protection for login and registration, cost protection
 * for AI lease summaries, and memory protection for file uploads.
 * NOTE: the express-rate-limit counters here are in memory per Cloud Run instance (see README
 * "Known limitations"). The site-wide daily AI cap is the exception: it is counted from the database.
 */
import { rateLimit } from 'express-rate-limit';
import { config } from '../config/env.js';
import { prisma } from '../db/prisma.js';
import { HttpError } from '../utils/httpError.js';

export const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: config.isTest ? 1000 : 10, // per IP per window
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) =>
    next(new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes.')),
});

/** Failed logins allowed per email address per 15 minutes. */
export const LOGIN_FAILURES_PER_EMAIL = 5;

/**
 * Second login limit, keyed on the submitted email (trimmed and lowercased, like the
 * login schema does) instead of the IP, so guesses spread over many IPs still stop
 * after 5 wrong passwords for one account. Successful logins (302) don't count.
 * Unknown and existing emails are limited the same way, with the same message as the
 * IP limit, so the response doesn't reveal whether an account exists.
 * Trade-off: someone who knows an email can lock that account out for 15 minutes.
 * NOTE: the counter is in memory per Cloud Run instance (README "Known limitations").
 */
export const loginEmailRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: LOGIN_FAILURES_PER_EMAIL,
  keyGenerator: (req) => `email:${String(req.body.email).trim().toLowerCase()}`,
  // No email in the form: nothing to key on, and validation answers 400 right after.
  skip: (req) => typeof req.body?.email !== 'string',
  skipSuccessfulRequests: true, // "successful" = status below 400, i.e. the login redirect
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) =>
    next(new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes.')),
});

/** AI lease summaries allowed per student per hour (each one costs money). */
export const LEASE_SUMMARIES_PER_HOUR = 5;
/** AI lease summaries allowed per IP address per hour (many accounts, one machine). */
export const LEASE_SUMMARIES_PER_IP_PER_HOUR = 10;
/** AI lease summaries allowed per day across ALL users: a ceiling on the AI bill. */
export const LEASE_SUMMARIES_PER_DAY = 50;

/**
 * Shared settings for the two in-memory lease limiters. Each is mounted BEFORE the upload
 * middleware, so an over-limit request is refused before multer reads up to 5 MB
 * into memory. Only uploads that pass the PDF check stay counted (requirePdf sets
 * req.leaseCounted): a missing, too-large, or non-PDF file, or a request refused by
 * one of the other limiters, is un-counted when its response finishes. An upload that
 * reached the AI stays counted even if the AI's reply is rejected, so retries can't
 * skip the limit.
 */
function leaseLimiter({ windowMs, limit, keyGenerator, message }) {
  return rateLimit({
    windowMs,
    limit,
    ...(keyGenerator && { keyGenerator }), // none = the library's IP key (handles IPv6)
    // "Failed" here means "refused before the PDF check passed": those don't count.
    skipFailedRequests: true,
    requestWasSuccessful: (req) => req.leaseCounted === true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res, next) => next(new HttpError(429, 'RATE_LIMITED', message)),
  });
}

/**
 * The in-memory AI lease summary limits, checked in this order:
 *   1. per student: 5 per hour, counted by USER id, so students sharing campus Wi-Fi
 *      don't use up each other's limit;
 *   2. per IP: 10 per hour, so one person with many accounts is still slowed down
 *      (student emails aren't verified yet).
 * The third limit, 50 per day for the whole site, is `leaseDailyCap` below (database).
 * createApp() makes one set per app (tests can pass smaller limits); read them through
 * `leaseSummaryLimit` below.
 * NOTE: these counters are in memory per Cloud Run instance (README "Known limitations"),
 * so with N instances the real ceilings are N times higher.
 * @param {{ perUser?: number, perIp?: number }} [limits]
 * @returns {Function[]} the two middleware, in order
 */
export function createLeaseSummaryLimiters({
  perUser = LEASE_SUMMARIES_PER_HOUR,
  perIp = LEASE_SUMMARIES_PER_IP_PER_HOUR,
} = {}) {
  const HOUR = 60 * 60 * 1000;
  return [
    leaseLimiter({
      windowMs: HOUR,
      limit: perUser,
      keyGenerator: (req) => `user:${req.user.id}`,
      message: `You can summarize up to ${perUser} leases per hour. Please try again later.`,
    }),
    leaseLimiter({
      windowMs: HOUR,
      limit: perIp,
      message:
        'Too many lease summaries from your network in the last hour. Please try again later.',
    }),
  ];
}

/** Route middleware that runs this app's own in-memory lease limiters in order (see createApp). */
export function leaseSummaryLimit(req, res, next) {
  const [perUser, perIp] = req.app.locals.leaseSummaryLimiters;
  perUser(req, res, (err) => {
    if (err) return next(err);
    perIp(req, res, next);
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Site-wide daily cap on AI lease summaries: a hard ceiling on what the AI can cost.
 * Counted from the database (lease_summaries rows saved in the last 24 hours), not in
 * memory, so it survives restarts and deploys and all Cloud Run instances share one
 * total. Runs after the per-student and per-IP limits and before the file is read.
 * The limit is `req.app.locals.leaseDailyLimit` (createApp; 50 unless a test passes less).
 * Only saved summaries count: an upload whose AI reply was rejected isn't saved, so it
 * doesn't count here (the per-student and per-IP limits still count it).
 * Not atomic: a few uploads arriving at the same moment can each see 49 and all go
 * through, so the cap can be passed by a handful. That's fine for a cost ceiling.
 */
export async function leaseDailyCap(req, res, next) {
  const limit = req.app.locals.leaseDailyLimit ?? LEASE_SUMMARIES_PER_DAY;
  const since = new Date(Date.now() - DAY_MS);
  const count = await prisma.leaseSummary.count({ where: { createdAt: { gte: since } } });
  if (count >= limit) {
    throw new HttpError(
      429,
      'RATE_LIMITED',
      "Stable has reached today's limit for AI lease summaries. Please try again tomorrow, " +
        'or enter your costs by hand in the cost calculator.',
    );
  }
  next();
}

/** File uploads (photos, floor plan images) allowed per user per hour. */
export const UPLOADS_PER_HOUR = 30;

/**
 * Rate limit for image uploads: 30 per user per hour, counted by USER id. Each
 * upload is read into memory (up to 5 MB) before it is checked, so this stops one
 * landlord (or a stolen landlord session) from tying up memory on our small Cloud
 * Run instances. It is mounted BEFORE the upload is read, and every request that
 * reaches it counts, including files that are then refused: those were read too.
 * createApp() makes one per app (tests get a fresh counter); routes use `uploadLimit`.
 */
export function createUploadLimiter() {
  return rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    limit: UPLOADS_PER_HOUR,
    keyGenerator: (req) => `user:${req.user.id}`,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res, next) =>
      next(
        new HttpError(
          429,
          'RATE_LIMITED',
          `You can upload up to ${UPLOADS_PER_HOUR} files per hour. Please try again later.`,
        ),
      ),
  });
}

/** Route middleware that uses this app's own upload limiter (see createApp). */
export function uploadLimit(req, res, next) {
  return req.app.locals.uploadLimiter(req, res, next);
}
