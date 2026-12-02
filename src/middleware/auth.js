/**
 * Authentication middleware: who is the user, and are they allowed in?
 *
 * The session stores ONLY the user's id. On every request `loadUser` re-reads
 * the user from the database, so a suspended account or changed role takes
 * effect immediately instead of waiting for the session to expire.
 */
import { prisma } from '../db/prisma.js';
import { BLOCKED_STATUSES } from '../services/auth.service.js';
import { forbidden, unauthorized } from '../utils/httpError.js';
import { wantsJson } from '../utils/request.js';

/** Fields of the user that are safe to attach to req/res.locals (never the hash). */
const PUBLIC_USER_FIELDS = { id: true, email: true, role: true, status: true, createdAt: true };

/**
 * Absolute session lifetime: 30 days after login, even if the session is used every
 * day. The cookie's 7-day expiry is "rolling" (each request extends it), so without
 * this a stolen cookie that keeps being used would work forever.
 */
export const SESSION_ABSOLUTE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * True if a logged-in session is too old. A session without `loginAt` (made before
 * this rule existed) counts as too old, so the user simply logs in again once.
 */
function sessionTooOld(session, now = Date.now()) {
  const loginAt = session.loginAt;
  return typeof loginAt !== 'number' || now - loginAt > SESSION_ABSOLUTE_LIFETIME_MS;
}

/**
 * Attach `req.user` (or null) for every request. Runs for public pages too so
 * the layout can show "Log out" when someone is logged in.
 */
export async function loadUser(req, res, next) {
  req.user = null;
  const userId = req.session?.userId;
  if (userId && sessionTooOld(req.session)) {
    // Logged in more than 30 days ago: delete that session row and start an empty one
    // (regenerate, not destroy, so the CSRF check below still has a session to read).
    // requireLogin then sends them to /login.
    await new Promise((resolve, reject) =>
      req.session.regenerate((err) => (err ? reject(err) : resolve())),
    );
  } else if (userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: PUBLIC_USER_FIELDS,
    });
    if (user && !BLOCKED_STATUSES.includes(user.status)) {
      req.user = user;
    } else {
      // User deleted, suspended, or rejected since login: drop the stale session.
      // Regenerate (delete the row, start an empty session) rather than destroy, so the
      // CSRF check below still has a session: a POST then gets a clean 403, not a 500.
      await new Promise((resolve, reject) =>
        req.session.regenerate((err) => (err ? reject(err) : resolve())),
      );
    }
  }
  res.locals.currentUser = req.user;
  next();
}

/**
 * Block anonymous requests. Mounted globally in app.js AFTER the public
 * routes, so every route registered later requires login by default.
 * Pages redirect to /login; API/JSON requests get 401.
 */
export function requireLogin(req, res, next) {
  if (req.user) return next();
  if (wantsJson(req)) return next(unauthorized());
  return res.redirect('/login');
}

/**
 * Allow only the listed roles. Use AFTER requireLogin.
 * @example router.get('/admin', requireRole('ADMIN'), handler)
 * @param {...('STUDENT'|'LANDLORD'|'ADMIN')} roles
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}

/**
 * Allow only ACTIVE accounts. Landlords start as PENDING and can log in and
 * look around, but anything that publishes (submitting a listing, etc.) must
 * be guarded by this middleware until an admin approves them.
 */
export function requireActiveAccount(req, res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.status !== 'ACTIVE') {
    return next(
      forbidden('Your account is pending approval by a Stable admin.', 'ACCOUNT_PENDING'),
    );
  }
  next();
}
