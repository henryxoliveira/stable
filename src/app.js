/**
 * Builds the Express app (without listening, so tests can use it directly).
 *
 * ORDER MATTERS. Read top to bottom to see what every request goes through:
 *   security headers → static files → /health → body parsing → session →
 *   load user (+ unread count) → CSRF → PUBLIC routes → requireLogin → protected routes → errors
 */
import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionMiddleware } from './middleware/session.js';
import { loadUser, requireLogin } from './middleware/auth.js';
import { loadUnreadCount } from './middleware/notifications.js';
import { csrfProtection, exposeCsrfToken } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import publicRoutes from './routes/public.routes.js';
import protectedRoutes from './routes/protected.routes.js';
import { createDefaultAiClient } from './services/leaseAi.service.js';
import { createDefaultStorage } from './services/storage.service.js';
import {
  LEASE_SUMMARIES_PER_DAY,
  createLeaseSummaryLimiters,
  createUploadLimiter,
} from './middleware/rateLimit.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param {object} [options]
 * @param {{ messages: { create: Function } } | null} [options.aiClient]
 *   The Claude client for lease summaries. Tests pass a fake here. When omitted,
 *   a real client is made only if ANTHROPIC_API_KEY is set and we are NOT in tests;
 *   otherwise it is null and AI features are turned off.
 * @param {import('./services/storage.service.js').FileStore | null} [options.storage]
 *   Where uploaded files are kept. Tests pass an in-memory store here. When omitted:
 *   the GCS_BUCKET bucket if set, memory in development and tests, and null in
 *   production without a bucket, which turns uploads off (503).
 * @param {{ perUser?: number, perIp?: number, perDay?: number }} [options.leaseLimits]
 *   Smaller AI lease limits for tests. Production uses the defaults in rateLimit.js.
 */
export function createApp({
  aiClient = createDefaultAiClient(),
  storage = createDefaultStorage(),
  leaseLimits,
} = {}) {
  const app = express();

  // Per-app (not per-module) so each test app starts with a fresh rate-limit counter.
  app.locals.aiClient = aiClient;
  app.locals.storage = storage;
  app.locals.leaseSummaryLimiters = createLeaseSummaryLimiters(leaseLimits);
  // The daily cap is counted in the database, so only its limit lives on the app.
  app.locals.leaseDailyLimit = leaseLimits?.perDay ?? LEASE_SUMMARIES_PER_DAY;
  app.locals.uploadLimiter = createUploadLimiter();

  // Cloud Run sits behind Google's HTTPS proxy; trust it so secure cookies
  // and req.ip (used by the rate limiter) work correctly.
  app.set('trust proxy', 1);
  app.set('view engine', 'ejs');
  app.set('views', path.join(here, 'views'));
  app.disable('x-powered-by');

  // Security headers. The Content Security Policy keeps helmet's defaults (scripts
  // and everything else from this site only) with ONE addition: images may also
  // come from OpenStreetMap's tile server, which draws the map (A5). Leaflet itself
  // is served from /vendor, so `script-src` stays 'self'.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { 'img-src': ["'self'", 'data:', 'https://tile.openstreetmap.org'] },
      },
    }),
  );

  // --- Public, no session needed ---
  app.use(express.static(path.join(here, 'public'), { maxAge: '1h' }));
  // Avoid paths ending in z: Cloud Run reserves some of them.
  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  // --- Parse input (small limits; file uploads will use multer separately) ---
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(express.json({ limit: '100kb' }));

  // --- Session, current user, CSRF ---
  app.use(sessionMiddleware);
  app.use(loadUser);
  app.use(loadUnreadCount); // header badge (logged-in users only)
  app.use(csrfProtection);
  app.use(exposeCsrfToken);

  // --- Public allow-list: login & register only ---
  app.use(publicRoutes);

  // --- Everything below requires login ---
  app.use(requireLogin);
  app.use(protectedRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
