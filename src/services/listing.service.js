/**
 * Listings (roadmap A3): database access, authorization, the audit trail, and
 * notifications. The RULES are not here: every status change asks canTransition()
 * in listing.workflow.js, and the buttons come from allowedMoves().
 *
 * A listing is the advertisement for ONE unit. Rent, beds, and the address come
 * from the unit and its property; the listing adds a title, a description, a
 * move-in date, and a lease length. It belongs to whoever owns the unit's property.
 *
 * Who can see a listing (the filter is IN the query, see visibleTo()):
 *   - a student: APPROVED listings whose landlord is ACTIVE, and only the public
 *     details (never the review history, an admin's comments, or the landlord's email)
 *   - a landlord: their own listings, in every status
 *   - an admin: every listing
 *   Anything else is a 404, so a listing's existence isn't revealed.
 *
 * Who can change one:
 *   - OWNER (the landlord): create a draft, edit it while it is a draft or was
 *     returned for changes, submit it (ACTIVE accounts only), archive it once approved
 *   - ADMIN: approve, return with a comment, or reject a submitted listing; archive
 *     an approved one. Admins never create or edit listings (403).
 *
 * Every status change runs in ONE transaction: lock the listing row, ask the
 * rules, update the status, write a listing_events row (who, from, to, comment),
 * and write the notifications. Archiving also closes the unit's open applications
 * (application.service.js), in that same transaction.
 */
import { prisma } from '../db/prisma.js';
import { assertOwnership } from '../middleware/authorize.js';
import { SCU_LOCATION, exactMilesFromScu, milesFromScu } from '../utils/geo.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../utils/httpError.js';
import { closeForArchivedListing, countOpenForUnit } from './application.service.js';
import { splitCents } from './cost.service.js';
import {
  ACTORS,
  EDITABLE_STATES,
  LIVE_STATES,
  STATES,
  STATE_LABELS,
  allowedMoves,
  canEdit,
  canTransition,
} from './listing.workflow.js';
import { NOTIFICATION_TYPES as N, notify, withComment } from './notification.service.js';
import { getUnitForEdit } from './property.service.js';

const S = STATES;
const TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

/**
 * The moves a request can ask for, by URL slug. Each one leads to a different
 * status, so the slug alone says which move is meant.
 */
export const MOVES = Object.freeze({
  submit: { to: S.SUBMITTED, label: 'Submit for review' },
  archive: { to: S.ARCHIVED, label: 'Archive' },
  approve: { to: S.APPROVED, label: 'Approve' },
  'request-changes': { to: S.CHANGES_REQUESTED, label: 'Request changes' },
  reject: { to: S.REJECTED, label: 'Reject' },
});

/** Target status → URL slug (for the buttons). */
const SLUG_FOR_STATE = Object.fromEntries(Object.entries(MOVES).map(([slug, m]) => [m.to, slug]));

/** The unit, its property, the landlord, the floor plans, and the photos: what every page shows. */
const DETAIL_INCLUDE = {
  unit: {
    include: {
      property: { include: { owner: { select: { id: true, email: true, status: true } } } },
      floorPlans: { orderBy: { name: 'asc' } },
    },
  },
  photos: { orderBy: { position: 'asc' }, select: { id: true } },
};
/** The audit trail. Loaded for the landlord and admins only, never for students. */
const EVENTS_INCLUDE = {
  events: { orderBy: { createdAt: 'asc' }, include: { actor: { select: { email: true } } } },
};

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

/**
 * The Prisma filter for "listings this user may see". It goes INTO the query, so
 * rows a user may not see are never loaded (not just hidden on the page):
 *   admin    → every listing
 *   landlord → listings of units in their own properties
 *   student  → APPROVED listings whose landlord is ACTIVE, and nothing else
 */
export function visibleTo(user) {
  if (user.role === 'ADMIN') return {};
  if (user.role === 'LANDLORD') return { unit: { property: { ownerId: user.id } } };
  return { status: S.APPROVED, unit: { property: { owner: { status: 'ACTIVE' } } } };
}

/** The address a listing photo is served from (photo.service.js checks who may load it). */
export const photoUrl = (listingId, photoId) => `/listings/${listingId}/photos/${photoId}`;

/** The address a floor plan's image is served from (floorPlanImage.service.js checks access). */
export const floorPlanImageUrl = (floorPlanId) => `/floor-plans/${floorPlanId}/image`;

/** How `user` relates to a listing they are allowed to see. */
function viewerRole(user, listing) {
  if (user.role === 'ADMIN') return ACTORS.ADMIN;
  if (listing.unit.property.ownerId === user.id) return ACTORS.OWNER;
  return 'STUDENT';
}

/**
 * Who is acting on a listing: its OWNER or an ADMIN. Anyone else (another
 * landlord, a student, a missing id) gets 404.
 */
function actorFor(user, listing) {
  if (!listing) throw notFound();
  if (user.role === 'ADMIN') return ACTORS.ADMIN;
  if (user.role === 'LANDLORD' && listing.unit.property.ownerId === user.id) return ACTORS.OWNER;
  throw notFound();
}

/**
 * Load a listing for its OWNER to change: 404 if they can't see it (another
 * landlord's, or missing), 403 if they can see it but don't own it (an admin).
 */
async function loadForOwner(user, id) {
  const listing = await prisma.listing.findUnique({
    where: { id },
    include: { ...DETAIL_INCLUDE, ...EVENTS_INCLUDE },
  });
  assertOwnership(user, listing?.unit.property);
  if (listing.unit.property.ownerId !== user.id) {
    throw forbidden('Only the landlord who owns this listing can change it.');
  }
  return listing;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Turn a canTransition() refusal into an HTTP error. */
function refusalError(result) {
  if (result.code === 'WRONG_ACTOR') return forbidden(result.reason, 'WRONG_ACTOR');
  if (result.code === 'COMMENT_REQUIRED') {
    return badRequest(result.reason, { comment: result.reason });
  }
  return conflict(result.reason, result.code);
}

const notEditable = (status) =>
  conflict(
    `This listing is ${STATE_LABELS[status].toLowerCase()}, so it can't be edited.`,
    'LISTING_NOT_EDITABLE',
  );

/** The id lets the page link to the listing the unit already has. */
const alreadyListed = (listingId) =>
  new HttpError(409, 'LISTING_EXISTS', 'This unit already has a listing.', { listingId });

// ---------------------------------------------------------------------------
// Shaping a listing for pages and JSON
// ---------------------------------------------------------------------------

/** The buttons this person sees now (from allowedMoves()), with what each form needs. */
export function movesFor(status, role) {
  if (role === 'STUDENT') return [];
  return allowedMoves(status, role).map((m) => {
    const slug = SLUG_FOR_STATE[m.to];
    return { slug, label: MOVES[slug].label, commentRequired: m.commentRequired };
  });
}

/**
 * The admin's comment to show at the top of the landlord's page: only while the
 * listing is still in the state that comment put it in (returned for changes,
 * rejected, or archived by an admin).
 */
function reviewComment(listing) {
  const last = listing.events.at(-1);
  const applies =
    last?.actorType === ACTORS.ADMIN && last.toStatus === listing.status && last.comment;
  return applies ? last.comment : null;
}

/**
 * Shape a listing for pages and JSON. Students get the public details only;
 * the landlord and admins also get the landlord's email, the review history,
 * and the latest review comment.
 * @param {object} listing  loaded with DETAIL_INCLUDE (and EVENTS_INCLUDE unless a student)
 * @param {'OWNER'|'ADMIN'|'STUDENT'} role
 * @param {{ openApplications?: number }} [extra]
 */
function present(listing, role, { openApplications = 0 } = {}) {
  const { unit } = listing;
  const { property } = unit;
  // What a full unit costs each month, and the most one person pays if every bed is taken.
  const monthlyTotalCents = unit.rentCents + unit.utilitiesCents + unit.parkingCents;
  const perPersonCents = splitCents(monthlyTotalCents, unit.beds).shares[0];

  const view = {
    id: listing.id,
    status: listing.status,
    statusLabel: STATE_LABELS[listing.status],
    title: listing.title,
    description: listing.description,
    availableFrom: listing.availableFrom.toISOString().slice(0, 10), // "2027-09-01"
    leaseMonths: listing.leaseMonths,
    // In upload order; the first one is the thumbnail on the list of listings.
    photos: listing.photos.map((p) => ({ id: p.id, url: photoUrl(listing.id, p.id) })),
    unit: {
      id: unit.id,
      label: unit.label,
      bedrooms: unit.bedrooms,
      beds: unit.beds,
      bathrooms: unit.bathrooms,
      squareFeet: unit.squareFeet,
      rentCents: unit.rentCents,
      utilitiesCents: unit.utilitiesCents,
      parkingCents: unit.parkingCents,
      status: unit.status,
      floorPlans: unit.floorPlans.map((f) => ({
        name: f.name,
        squareFeet: f.squareFeet,
        notes: f.notes,
        imageUrl: f.imageKey ? floorPlanImageUrl(f.id) : null,
      })),
    },
    property: {
      name: property.name,
      address: property.address,
      city: property.city,
      state: property.state,
      postalCode: property.postalCode,
      description: property.description,
    },
    costs: { monthlyTotalCents, people: unit.beds, perPersonCents },
    // Straight-line miles from SCU (one decimal), or null if the property has no map location.
    distanceMiles: milesFromScu(property.latitude, property.longitude),
    viewer: {
      role,
      canEdit: role === ACTORS.OWNER && canEdit(listing.status),
      canApply: role === 'STUDENT' && unit.status === 'AVAILABLE',
      moves: movesFor(listing.status, role),
    },
  };
  if (role === 'STUDENT') return view;

  return {
    ...view,
    property: { ...view.property, id: property.id },
    ownerEmail: property.owner.email,
    submittedAt: listing.submittedAt,
    createdAt: listing.createdAt,
    reviewComment: reviewComment(listing),
    openApplications,
    events: listing.events.map((e) => ({
      actorType: e.actorType,
      actorEmail: e.actor.email,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      comment: e.comment,
      createdAt: e.createdAt,
    })),
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * The rows a student may browse, narrowed by their filters. WHO may see WHAT is
 * always decided in the query (visibleTo(), plus "the unit is still available"),
 * and so is "fits at least N people". The price per person and the distance are
 * worked out from each row, so those two are applied to the rows the query
 * returned. That is fine for a prototype's few hundred listings; a bigger site
 * would do the distance in SQL.
 * @param {{ maxRentCents?: number, maxMiles?: number, minBeds?: number }} filters  validated by zod
 */
async function browseRows(user, { maxRentCents, maxMiles, minBeds } = {}) {
  const visible = visibleTo(user);
  const rows = await prisma.listing.findMany({
    where: {
      ...visible,
      unit: {
        ...visible.unit,
        status: 'AVAILABLE',
        ...(minBeds ? { beds: { gte: minBeds } } : {}),
      },
    },
    orderBy: [{ unit: { rentCents: 'asc' } }, { createdAt: 'desc' }],
    include: DETAIL_INCLUDE,
  });
  return rows.filter((row) => {
    const { property } = row.unit;
    if (maxMiles !== undefined) {
      // A place with no map location can't be "within N miles", so it is left out.
      const miles = exactMilesFromScu(property.latitude, property.longitude);
      if (miles === null || miles > maxMiles) return false;
    }
    if (maxRentCents !== undefined) {
      const { unit } = row;
      const total = unit.rentCents + unit.utilitiesCents + unit.parkingCents;
      if (splitCents(total, unit.beds).shares[0] > maxRentCents) return false;
    }
    return true;
  });
}

/**
 * The listings page. A student browses APPROVED listings of units that are still
 * available, cheapest first, narrowed by their filters; a landlord sees their own
 * and an admin sees them all (the filters are for browsing and don't apply to them).
 * @param {{ maxRentCents?: number, maxMiles?: number, minBeds?: number }} [filters]
 */
export async function listForViewer(user, filters = {}) {
  if (user.role === 'STUDENT') {
    return (await browseRows(user, filters)).map((listing) => present(listing, 'STUDENT'));
  }
  const listings = await prisma.listing.findMany({
    where: visibleTo(user),
    orderBy: { createdAt: 'desc' },
    include: { ...DETAIL_INCLUDE, ...EVENTS_INCLUDE },
  });
  return listings.map((listing) => present(listing, viewerRole(user, listing)));
}

/**
 * How many listings a distance filter left out only because their property has no
 * map location (they match every other filter). 0 when there is no distance filter.
 * The browse page says so, instead of those listings vanishing without a word.
 * @param {{ maxRentCents?: number, maxMiles?: number, minBeds?: number }} [filters]
 */
export async function countWithoutLocation(user, filters = {}) {
  if (filters.maxMiles === undefined) return 0;
  const rows = await browseRows(user, { ...filters, maxMiles: undefined });
  return rows.filter((row) => row.unit.property.latitude === null).length;
}

/** How many listings a student could browse with no filters ("3 of 12 listings"). */
export function countBrowsable(user) {
  const visible = visibleTo(user);
  return prisma.listing.count({
    where: { ...visible, unit: { ...visible.unit, status: 'AVAILABLE' } },
  });
}

/**
 * What the map shows a student: one pin per browsable listing whose property
 * has a map location, with the same filters as the list. Built from the same
 * rows as the list, so the map can never show a listing the list would not.
 * @returns {Promise<{ campus: { lat: number, lng: number }, listings: object[], unmappedCount: number }>}
 */
export async function listForMap(user, filters = {}) {
  const rows = await browseRows(user, filters);
  const hasLocation = (row) =>
    row.unit.property.latitude !== null && row.unit.property.longitude !== null;
  // Listings the list shows for these filters but the map can't place. (With a distance
  // filter the list leaves them out too, so this is then 0.)
  const unmappedCount = rows.filter((row) => !hasLocation(row)).length;
  const listings = rows.filter(hasLocation).map((row) => {
    const view = present(row, 'STUDENT');
    return {
      id: view.id,
      title: view.title,
      url: `/listings/${view.id}`,
      lat: row.unit.property.latitude,
      lng: row.unit.property.longitude,
      perPersonCents: view.costs.perPersonCents,
      rentCents: view.unit.rentCents,
      beds: view.unit.beds,
      distanceMiles: view.distanceMiles,
    };
  });
  return { campus: { ...SCU_LOCATION }, listings, unmappedCount };
}

/**
 * The listings with these ids that `user` may see, in the order the ids were
 * given (used by the Saved page). Ids the user may not see are simply left out.
 * @param {string[]} ids
 */
export async function listByIdsForViewer(user, ids) {
  if (ids.length === 0) return [];
  const isStudent = user.role === 'STUDENT';
  const listings = await prisma.listing.findMany({
    where: { id: { in: ids }, ...visibleTo(user) },
    include: { ...DETAIL_INCLUDE, ...(isStudent ? {} : EVENTS_INCLUDE) },
  });
  const byId = new Map(listings.map((listing) => [listing.id, listing]));
  return ids
    .filter((id) => byId.has(id))
    .map((id) => present(byId.get(id), viewerRole(user, byId.get(id))));
}

/** One listing, for anyone allowed to see it (404 otherwise). */
export async function getForViewer(user, id) {
  const isStudent = user.role === 'STUDENT';
  const listing = await prisma.listing.findFirst({
    where: { id, ...visibleTo(user) },
    include: { ...DETAIL_INCLUDE, ...(isStudent ? {} : EVENTS_INCLUDE) },
  });
  if (!listing) throw notFound();
  // Archiving closes the unit's open applications, so the page says how many there are.
  const openApplications =
    !isStudent && listing.status === S.APPROVED ? await countOpenForUnit(listing.unitId) : 0;
  return present(listing, viewerRole(user, listing), { openApplications });
}

/** The admin review queue: submitted listings, oldest submission first (first come, first served). */
export async function listReviewQueue() {
  const listings = await prisma.listing.findMany({
    where: { status: S.SUBMITTED },
    orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    include: { ...DETAIL_INCLUDE, ...EVENTS_INCLUDE },
  });
  return listings.map((listing) => present(listing, ACTORS.ADMIN));
}

/** How many listings are waiting (shown on the admin dashboard). */
export function countReviewQueue() {
  return prisma.listing.count({ where: { status: S.SUBMITTED } });
}

/** The latest admin decisions on listings, newest first. */
export function listRecentDecisions(take = 20) {
  return prisma.listingEvent.findMany({
    where: { actorType: ACTORS.ADMIN },
    orderBy: { createdAt: 'desc' },
    take,
    select: {
      id: true,
      toStatus: true,
      comment: true,
      createdAt: true,
      actor: { select: { email: true } },
      listing: { select: { id: true, title: true } },
    },
  });
}

/** The landlord's available units that have no live listing yet ("Create a listing" links). */
export function listUnlistedUnits(user) {
  return prisma.unit.findMany({
    where: {
      property: { ownerId: user.id },
      status: 'AVAILABLE',
      listings: { none: { status: { in: [...LIVE_STATES] } } },
    },
    orderBy: [{ property: { name: 'asc' } }, { label: 'asc' }],
    select: { id: true, label: true, property: { select: { id: true, name: true } } },
  });
}

/**
 * For the "new listing" page: the landlord's own unit (404 for anyone else's,
 * 403 for an admin), plus the id of its live listing if it already has one.
 */
export async function getUnitForNewListing(user, unitId) {
  const unit = await getUnitForEdit(user, unitId);
  const live = await prisma.listing.findFirst({
    where: { unitId, status: { in: [...LIVE_STATES] } },
    select: { id: true },
  });
  return { unit, liveListingId: live?.id ?? null };
}

/** A listing for its edit page: owner only, and only while it can be edited (409 otherwise). */
export async function getForEdit(user, id) {
  const listing = await loadForOwner(user, id);
  if (!canEdit(listing.status)) throw notEditable(listing.status);
  return present(listing, ACTORS.OWNER);
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Create a DRAFT listing for one of the landlord's own units.
 * A unit can have only one live listing: the check below gives a friendly 409,
 * and the database's partial unique index is the backstop when two requests
 * arrive at the same moment (Prisma error P2002, turned into the same 409).
 * @param {{ title: string, description: string, availableFrom: Date, leaseMonths: number }} input  validated by zod
 */
export async function createDraft(user, unitId, input) {
  const { unit, liveListingId } = await getUnitForNewListing(user, unitId);
  if (liveListingId) throw alreadyListed(liveListingId);
  if (unit.status !== 'AVAILABLE') {
    throw conflict("This unit is leased, so it can't be listed.", 'UNIT_NOT_AVAILABLE');
  }
  const check = canTransition(null, S.DRAFT, ACTORS.OWNER);
  if (!check.allowed) throw refusalError(check);

  let id;
  try {
    id = await prisma.$transaction(async (tx) => {
      const listing = await tx.listing.create({ data: { ...input, unitId, status: S.DRAFT } });
      await tx.listingEvent.create({
        data: {
          listingId: listing.id,
          actorId: user.id,
          actorType: ACTORS.OWNER,
          fromStatus: null,
          toStatus: S.DRAFT,
        },
      });
      return listing.id;
    }, TX_OPTIONS);
  } catch (err) {
    if (err.code !== 'P2002') throw err;
    const { liveListingId: other } = await getUnitForNewListing(user, unitId);
    throw alreadyListed(other);
  }
  return getForViewer(user, id);
}

/**
 * Change a listing's text. Owner only, and only as a draft or after an admin
 * returned it. The update itself re-checks the status (`WHERE status IN …`), so
 * an edit can never land on a listing that was submitted a moment earlier: the
 * admin reviews exactly what was submitted, and students see exactly what was approved.
 */
export async function updateDraft(user, id, input) {
  const listing = await loadForOwner(user, id);
  if (!canEdit(listing.status)) throw notEditable(listing.status);
  const { count } = await prisma.listing.updateMany({
    where: { id, status: { in: [...EDITABLE_STATES] } },
    data: input,
  });
  if (count === 0) {
    const now = await prisma.listing.findUnique({ where: { id }, select: { status: true } });
    throw notEditable(now.status);
  }
  return getForViewer(user, id);
}

/**
 * Make one move on a listing (submit, approve, request changes, reject, archive).
 * @param {object} user
 * @param {string} id  listing id
 * @param {keyof typeof MOVES} slug
 * @param {{ comment?: string }} [input]  validated by zod
 * @param {Date} [now]
 */
export async function move(user, id, slug, { comment } = {}, now = new Date()) {
  const def = MOVES[slug];
  if (!def) throw notFound();

  await prisma.$transaction(async (tx) => {
    // Lock the row: two admins deciding at the same moment run one after the
    // other, and the second one sees the first one's result (409).
    await tx.$queryRaw`SELECT id FROM listings WHERE id = ${id}::uuid FOR UPDATE`;
    const listing = await tx.listing.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    const role = actorFor(user, listing); // 404 for strangers

    const check = canTransition(listing.status, def.to, role, { comment });
    if (!check.allowed) throw refusalError(check);
    // The route checks this too (requireActiveAccount); checked again here so a
    // pending landlord can't publish even if a future route forgets.
    if (check.action === 'submit' && user.status !== 'ACTIVE') {
      throw forbidden('Your account is pending approval by a Stable admin.', 'ACCOUNT_PENDING');
    }

    // Off the market: nobody keeps an application (or an offer) for this unit.
    if (def.to === S.ARCHIVED) await closeForArchivedListing(tx, listing.unitId);

    await tx.listing.update({
      where: { id },
      data: { status: def.to, ...(def.to === S.SUBMITTED ? { submittedAt: now } : {}) },
    });
    await tx.listingEvent.create({
      data: {
        listingId: id,
        actorId: user.id,
        actorType: role,
        fromStatus: listing.status,
        toStatus: def.to,
        comment: comment ?? null,
      },
    });
    await notifyMove(tx, { user, listing, to: def.to, comment });
  }, TX_OPTIONS);

  return getForViewer(user, id);
}

// ---------------------------------------------------------------------------
// Notifications (written in the same transaction as the move)
// ---------------------------------------------------------------------------

/**
 * A landlord submitting tells every admin; an admin's decision tells the
 * landlord. notify() never notifies the person who acted, so a landlord
 * archiving their own listing hears nothing.
 */
async function notifyMove(tx, { user, listing, to, comment }) {
  const title = `“${listing.title}”`;
  const { unit } = listing;

  if (to === S.SUBMITTED) {
    const admins = await tx.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    return notify(tx, {
      recipientIds: admins.map((a) => a.id),
      actorId: user.id,
      type: N.LISTING_SUBMITTED,
      message: `${user.email} submitted the listing ${title} (unit ${unit.label} at ${unit.property.name}) for review.`,
      link: '/admin/listings',
    });
  }

  const notices = {
    [S.APPROVED]: [
      N.LISTING_APPROVED,
      `Your listing ${title} was approved. Students can see it now.`,
    ],
    [S.CHANGES_REQUESTED]: [
      N.LISTING_CHANGES_REQUESTED,
      `A Stable admin asked for changes to your listing ${title}.`,
    ],
    [S.REJECTED]: [N.LISTING_REJECTED, `Your listing ${title} was rejected.`],
    [S.ARCHIVED]: [
      N.LISTING_ARCHIVED,
      `A Stable admin archived your listing ${title}. Students can no longer see it.`,
    ],
  };
  const [type, text] = notices[to];
  return notify(tx, {
    recipientIds: [unit.property.ownerId],
    actorId: user.id,
    type,
    message: withComment(text, comment),
    link: `/listings/${listing.id}`,
  });
}
