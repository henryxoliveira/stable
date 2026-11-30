/**
 * HTTP handlers for in-app notifications. Thin: every call passes `req.user` to
 * the service, which only ever reads or changes that user's own notifications.
 */
import * as notifications from '../services/notification.service.js';
import { expireDueOffers } from '../services/application.service.js';
import { wantsJson } from '../utils/request.js';
import { formatPacific } from '../utils/time.js';

/**
 * Offers expire on read (check-on-read), and expiring one writes its notifications.
 * So before listing, expire any due offer on an application this user is part of:
 * as an accepted member of its group, or as the owner of its unit's property.
 * Then an "offer expired" notice shows up here even if nobody opened the application.
 */
function expireMyDueOffers(user) {
  return expireDueOffers({
    OR: [
      { group: { members: { some: { userId: user.id } } } },
      { unit: { property: { ownerId: user.id } } },
    ],
  });
}

/** GET /notifications: newest first. */
export async function index(req, res) {
  await expireMyDueOffers(req.user);
  const data = await notifications.listMine(req.user);
  res.render('notifications/index', { ...data, formatPacific });
}

/** GET /api/notifications */
export async function apiIndex(req, res) {
  await expireMyDueOffers(req.user);
  res.json(await notifications.listMine(req.user));
}

/** POST /notifications/:id/read and /api/notifications/:id/read */
export async function markRead(req, res) {
  const notification = await notifications.markRead(req.user, req.valid.id);
  if (wantsJson(req)) return res.json({ notification });
  res.redirect('/notifications');
}

/** POST /notifications/read-all and /api/notifications/read-all */
export async function markAllRead(req, res) {
  const marked = await notifications.markAllRead(req.user);
  if (wantsJson(req)) return res.json({ marked });
  res.redirect('/notifications');
}
