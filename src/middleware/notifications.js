/**
 * The unread count for the header badge. Runs after loadUser, for logged-in
 * users loading an HTML page with GET only: POSTs redirect or re-render a form,
 * and JSON clients ask /api/notifications instead, so they skip the extra query.
 */
import { unreadCount } from '../services/notification.service.js';
import { wantsJson } from '../utils/request.js';

export async function loadUnreadCount(req, res, next) {
  res.locals.unreadCount = 0;
  if (req.user && req.method === 'GET' && !wantsJson(req))
    res.locals.unreadCount = await unreadCount(req.user);
  next();
}
