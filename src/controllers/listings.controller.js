/**
 * HTTP handlers for listings (roadmap A3). Thin: read `req.valid`, call
 * listing.service.js, then render / redirect (HTML forms) or send JSON.
 *
 * For HTML forms, a 400/409 shows the page the person was on again, with the
 * message. 403/404 go to the central error handler, so nothing leaks.
 */
import * as listings from '../services/listing.service.js';
import { STATE_LABELS } from '../services/listing.workflow.js';
import { MAX_PHOTOS_PER_LISTING } from '../services/photo.service.js';
import { savedIds } from '../services/savedListing.service.js';
import { HttpError } from '../utils/httpError.js';
import { formatCents } from '../utils/money.js';
import { wantsJson } from '../utils/request.js';
import { formatDateOnly, formatPacific } from '../utils/time.js';

const viewHelpers = { formatCents, formatDateOnly, formatPacific, STATE_LABELS };

/** A refusal the person can fix on the page (bad input, or the listing changed meanwhile). */
const isFormError = (err) => err instanceof HttpError && (err.status === 400 || err.status === 409);
const formErrors = (err) => ({ ...(err.details ?? {}), _form: err.message });

// --- lists -------------------------------------------------------------------

/** The filters a student asked for (already checked by zod); nobody else has any. */
const filtersOf = (req) => {
  if (req.user.role !== 'STUDENT') return {};
  const { maxRentCents, maxMiles, minBeds } = req.valid ?? {};
  return { maxRentCents, maxMiles, minBeds };
};

const FILTER_FIELDS = ['maxRent', 'maxMiles', 'minBeds'];

/**
 * The filled-in filter boxes as a query string ("?maxMiles=1.5&minBeds=2", or ""),
 * so the list and the map can link to each other and keep the same filters.
 * @param {Record<string, unknown>} values  what was typed (the request's query string)
 */
function filterQueryString(values) {
  const params = new URLSearchParams();
  for (const field of FILTER_FIELDS) {
    const value = values[field];
    if (typeof value === 'string' && value.trim() !== '') params.set(field, value.trim());
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** The student's list of listings with its filter form. */
async function renderBrowse(req, res, { status = 200, errors = {}, values = req.query } = {}) {
  // With a bad filter nothing is listed: the person fixes the box first.
  const hasErrors = Object.keys(errors).length > 0;
  const [list, total, saved, withoutLocation] = await Promise.all([
    hasErrors ? [] : listings.listForViewer(req.user, filtersOf(req)),
    listings.countBrowsable(req.user),
    savedIds(req.user),
    hasErrors ? 0 : listings.countWithoutLocation(req.user, filtersOf(req)),
  ]);
  const filterQuery = filterQueryString(values);
  res.status(status).render('listings/browse', {
    listings: list,
    savedIds: saved, // a Set of listing ids, for the "Saved" mark on each card
    total,
    withoutLocation,
    filtered: filterQuery !== '',
    filterQuery,
    errors,
    values,
    ...viewHelpers,
  });
}

/**
 * GET /map (students). The page itself has no listings in it: /js/map.js asks
 * GET /api/map/listings (with the same filters) and draws the pins. With a bad
 * filter the page shows the message and asks for nothing.
 */
function renderMap(req, res, { status = 200, errors = {} } = {}) {
  const filterQuery = filterQueryString(req.query);
  res.status(status).render('listings/map', {
    feed: Object.keys(errors).length === 0 ? `/api/map/listings${filterQuery}` : null,
    filtered: filterQuery !== '',
    filterQuery,
    errors,
    values: req.query,
  });
}
export const map = (req, res) => renderMap(req, res);
export const mapInvalid = (req, res, { errors }) => renderMap(req, res, { status: 400, errors });

/**
 * GET /listings. One address, three audiences: a student browses approved
 * listings (with filters), a landlord manages their own, an admin sees them all.
 * The service decides which rows each one gets.
 */
export async function index(req, res) {
  if (req.user.role === 'STUDENT') return renderBrowse(req, res);
  const list = await listings.listForViewer(req.user);
  const unlistedUnits =
    req.user.role === 'LANDLORD' ? await listings.listUnlistedUnits(req.user) : [];
  res.render('listings/index', { listings: list, unlistedUnits, ...viewHelpers });
}

/**
 * `validate()` hook for a bad filter on the page. Filters are for students; a
 * landlord's or an admin's list has none, so for them the query string is ignored.
 */
export const browseInvalid = (req, res, { errors }) =>
  // (validate() hands over the form BODY as `values`; a filter form is a GET, so
  // renderBrowse reads what was typed from the query string instead.)
  req.user.role === 'STUDENT' ? renderBrowse(req, res, { status: 400, errors }) : index(req, res);

/** GET /api/listings */
export async function apiIndex(req, res) {
  const filters = filtersOf(req);
  const [list, withoutLocation] = await Promise.all([
    listings.listForViewer(req.user, filters),
    // Students only: how many the distance filter left out for having no map location.
    req.user.role === 'STUDENT' ? listings.countWithoutLocation(req.user, filters) : 0,
  ]);
  res.json({ listings: list, withoutLocation });
}

/** GET /api/map/listings: the pins for the map page (students only). */
export async function apiMap(req, res) {
  res.json(await listings.listForMap(req.user, filtersOf(req)));
}

/** GET /admin/listings: the review queue and the latest decisions. */
export async function queue(req, res) {
  const [waiting, decisions] = await Promise.all([
    listings.listReviewQueue(),
    listings.listRecentDecisions(),
  ]);
  res.render('admin/listings', { waiting, decisions, ...viewHelpers });
}

/** GET /api/admin/listings */
export async function apiQueue(req, res) {
  res.json({ listings: await listings.listReviewQueue() });
}

// --- one listing ---------------------------------------------------------------

/** The listing page. Also shown again (400/409) when a move made from it is refused. */
async function renderShow(req, res, { status = 200, errors = {}, values = {} } = {}) {
  const listing = await listings.getForViewer(req.user, req.valid.id);
  // Students get a Save / Remove button; nobody else has saved listings.
  const isSaved = req.user.role === 'STUDENT' && (await savedIds(req.user)).has(listing.id);
  res.status(status).render('listings/show', {
    listing,
    isSaved,
    errors,
    values,
    // false when the server has no file store: the page says so instead of showing the form
    uploadsEnabled: Boolean(req.app.locals.storage),
    maxPhotos: MAX_PHOTOS_PER_LISTING,
    ...viewHelpers,
  });
}

/** GET /listings/:id */
export const show = (req, res) => renderShow(req, res);

/** GET /api/listings/:id */
export async function apiShow(req, res) {
  res.json({ listing: await listings.getForViewer(req.user, req.valid.id) });
}

// --- the create / edit form ------------------------------------------------------

/**
 * The listing form. New: `req.valid.id` is the UNIT id (/units/:id/listings/new).
 * Edit: it is the LISTING id (/listings/:id/edit). `editing` tells them apart.
 */
function listingForm(editing) {
  return async (req, res, { status = 200, errors = {}, values } = {}) => {
    if (editing) {
      const listing = await listings.getForEdit(req.user, req.valid.id);
      const { title, description, availableFrom, leaseMonths } = listing;
      return res.status(status).render('listings/form', {
        listing,
        place: { ...listing.unit, propertyName: listing.property.name },
        action: `/listings/${listing.id}`,
        back: { href: `/listings/${listing.id}`, label: 'Back to the listing' },
        errors,
        values: values ?? { title, description, availableFrom, leaseMonths },
        ...viewHelpers,
      });
    }

    const { unit, liveListingId } = await listings.getUnitForNewListing(req.user, req.valid.id);
    // A unit has one live listing. Opening "new" again goes to the one that exists.
    if (liveListingId && status === 200) return res.redirect(`/listings/${liveListingId}`);
    res.status(status).render('listings/form', {
      listing: null,
      place: { ...unit, propertyName: unit.property.name },
      action: `/units/${unit.id}/listings`,
      back: { href: `/properties/${unit.propertyId}`, label: unit.property.name },
      errors,
      values: values ?? { leaseMonths: 12 },
      ...viewHelpers,
    });
  };
}

const renderNew = listingForm(false);
const renderEdit = listingForm(true);
export const newListing = (req, res) => renderNew(req, res);
export const edit = (req, res) => renderEdit(req, res);
export const newInvalid = (req, res, { errors, values }) =>
  renderNew(req, res, { status: 400, errors, values });
export const editInvalid = (req, res, { errors, values }) =>
  renderEdit(req, res, { status: 400, errors, values });

/**
 * Run a create or an update. JSON clients get `{ listing }` (201 for a create);
 * browsers go to the listing page, or see the form again with the message.
 */
async function save(req, res, { run, created = false, rerender }) {
  try {
    const listing = await run();
    if (wantsJson(req)) return res.status(created ? 201 : 200).json({ listing });
    return res.redirect(`/listings/${listing.id}`);
  } catch (err) {
    if (!isFormError(err) || wantsJson(req)) throw err;
    return rerender(req, res, {
      status: err.status,
      errors: formErrors(err),
      values: req.body ?? {},
    });
  }
}

/** POST /units/:id/listings */
export const create = (req, res) => {
  const { id: unitId, ...input } = req.valid;
  return save(req, res, {
    run: () => listings.createDraft(req.user, unitId, input),
    created: true,
    rerender: renderNew,
  });
};

/** POST /listings/:id */
export const update = (req, res) => {
  const { id, ...input } = req.valid;
  return save(req, res, {
    run: () => listings.updateDraft(req.user, id, input),
    rerender: renderEdit,
  });
};

// --- moves -------------------------------------------------------------------

/** `validate()` hook for the move forms, e.g. "request changes" without a comment. */
export const moveInvalid = (req, res, { errors, values }) =>
  renderShow(req, res, { status: 400, errors, values });

/**
 * POST /listings/:id/<move> and POST /admin/listings/:id/<move> (plus their
 * /api twins). Browsers go where the next step is: an admin who just decided a
 * listing returns to the review queue; everyone else stays on the listing page.
 */
export function moveHandler(slug) {
  return async (req, res) => {
    const { id, ...input } = req.valid;
    try {
      const listing = await listings.move(req.user, id, slug, input);
      if (wantsJson(req)) return res.json({ listing });
      const decided = req.user.role === 'ADMIN' && slug !== 'archive';
      return res.redirect(decided ? '/admin/listings' : `/listings/${listing.id}`);
    } catch (err) {
      if (!isFormError(err) || wantsJson(req)) throw err;
      return renderShow(req, res, {
        status: err.status,
        errors: formErrors(err),
        values: req.body ?? {},
      });
    }
  };
}
