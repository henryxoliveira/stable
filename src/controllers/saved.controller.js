/**
 * HTTP handlers for saved listings (roadmap A6). Students only (the routes say
 * so). Thin: read `req.valid`, call savedListing.service.js, then render,
 * redirect (HTML forms), or send JSON.
 */
import * as saved from '../services/savedListing.service.js';
import { formatCents } from '../utils/money.js';
import { wantsJson } from '../utils/request.js';
import { formatDateOnly } from '../utils/time.js';

/** GET /saved */
export async function index(req, res) {
  res.render('listings/saved', {
    listings: await saved.listSaved(req.user),
    formatCents,
    formatDateOnly,
  });
}

/** GET /api/saved */
export async function apiIndex(req, res) {
  res.json({ listings: await saved.listSaved(req.user) });
}

/** POST /listings/:id/save */
export async function save(req, res) {
  await saved.save(req.user, req.valid.id);
  if (wantsJson(req)) return res.json({ saved: true });
  res.redirect(`/listings/${req.valid.id}`);
}

/**
 * POST /listings/:id/unsave. The form says which page it was sent from (`from`),
 * so removing a listing on the Saved page returns there.
 */
export async function unsave(req, res) {
  await saved.unsave(req.user, req.valid.id);
  if (wantsJson(req)) return res.json({ saved: false });
  res.redirect(req.valid.from === 'saved' ? '/saved' : `/listings/${req.valid.id}`);
}
