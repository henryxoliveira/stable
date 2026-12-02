/**
 * Everything here runs AFTER requireLogin (see app.js), so every route in
 * this file and the routers it mounts requires an authenticated user.
 */
import { Router } from 'express';
import * as applications from '../controllers/applications.controller.js';
import * as auth from '../controllers/auth.controller.js';
import * as costs from '../controllers/costs.controller.js';
import * as leases from '../controllers/leases.controller.js';
import * as dashboard from '../controllers/dashboard.controller.js';
import * as groups from '../controllers/groups.controller.js';
import * as props from '../controllers/properties.controller.js';
import * as listings from '../controllers/listings.controller.js';
import * as photos from '../controllers/photos.controller.js';
import * as saved from '../controllers/saved.controller.js';
import * as floorPlanImages from '../controllers/floorPlanImages.controller.js';
import * as admin from '../controllers/admin.controller.js';
import * as notifications from '../controllers/notifications.controller.js';
import { requireActiveAccount, requireRole } from '../middleware/auth.js';
import {
  floorPlanSchema,
  idParams,
  propertySchema,
  unitSchema,
} from '../validation/property.schemas.js';
import { validate } from '../middleware/validate.js';
import { z } from 'zod';
import {
  MOVE_BODIES as LISTING_MOVE_BODIES,
  browseQuery,
  listingIdParams,
  listingSchema,
  photoIdParams,
  unsaveBody,
} from '../validation/listing.schemas.js';
import { promoteSchema, rejectSchema, userIdParams } from '../validation/admin.schemas.js';
import {
  createGroupSchema,
  groupIdParams,
  groupInviteParams,
  inviteIdParams,
  inviteSchema,
  transferSchema,
} from '../validation/group.schemas.js';
import {
  compareQuery,
  costsIndexQuery,
  createEstimateSchema,
  estimateIdParams,
} from '../validation/cost.schemas.js';
import { leaseIdParams } from '../validation/leaseTerms.schema.js';
import { receiveImageUpload, receiveLeaseUpload, requirePdf } from '../middleware/upload.js';
import { leaseDailyCap, leaseSummaryLimit, uploadLimit } from '../middleware/rateLimit.js';
import {
  MOVE_BODIES,
  applicationIdParams,
  applyBody,
  unitIdParams,
} from '../validation/application.schemas.js';
import { MOVES } from '../services/application.service.js';
import { emptyBody, notificationIdParams } from '../validation/notification.schemas.js';

const router = Router();

router.get('/', (req, res) => res.redirect('/dashboard'));
router.post('/logout', auth.logout);

// Dashboards (placeholders), one per role.
router.get('/dashboard', dashboard.redirectToRoleDashboard);
router.get('/dashboard/student', requireRole('STUDENT'), dashboard.student);
router.get('/dashboard/landlord', requireRole('LANDLORD'), dashboard.landlord);
router.get('/dashboard/admin', requireRole('ADMIN'), dashboard.admin);

// Admin accounts (A1): approve or reject pending landlords, promote to admin.
// Admins only; everyone else gets 403 from requireRole.
const adminOnly = requireRole('ADMIN');
const userId = validate(userIdParams, { source: 'params' });

router.get('/admin/accounts', adminOnly, admin.accounts);
router.get('/api/admin/landlords/pending', adminOnly, admin.apiPending);
router.post('/admin/landlords/:id/approve', adminOnly, userId, admin.approve);
router.post(
  '/admin/landlords/:id/reject',
  adminOnly,
  userId,
  validate(rejectSchema, { view: admin.formInvalid }),
  admin.reject,
);
router.post(
  '/admin/promote',
  adminOnly,
  validate(promoteSchema, { view: admin.formInvalid }),
  admin.promote,
);

// JSON API
router.get('/api/me', dashboard.me);

// Properties, units, floor plans (A2). Landlords (pending ones too) create and
// edit their OWN; admins may view all but not edit (403); students get 403.
// Ownership (404 for other landlords) is checked in services/property.service.js.
// `/properties/new` is registered before `/properties/:id` so "new" isn't read as an id.
const landlord = requireRole('LANDLORD');
const landlordOrAdmin = requireRole('LANDLORD', 'ADMIN');
const id = validate(idParams, { source: 'params' });

router.get('/properties', landlordOrAdmin, props.index);
router.get('/api/properties', landlordOrAdmin, props.apiIndex);
router.get('/properties/new', landlord, props.newProperty);
router.post(
  '/properties',
  landlord,
  validate(propertySchema, { view: props.propertyInvalid }),
  props.createProperty,
);
router.get('/properties/:id', landlordOrAdmin, id, props.show);
router.get('/api/properties/:id', landlordOrAdmin, id, props.apiShow);
router.get('/properties/:id/edit', landlord, id, props.editProperty);
router.post(
  '/properties/:id',
  landlord,
  id,
  validate(propertySchema, { view: props.propertyInvalid }),
  props.updateProperty,
);

router.get('/properties/:id/units/new', landlord, id, props.newUnit);
router.post(
  '/properties/:id/units',
  landlord,
  id,
  validate(unitSchema, { view: props.newUnitInvalid }),
  props.createUnit,
);
router.get('/units/:id/edit', landlord, id, props.editUnit);
router.post(
  '/units/:id',
  landlord,
  id,
  validate(unitSchema, { view: props.editUnitInvalid }),
  props.updateUnit,
);

router.get('/units/:id/floor-plans/new', landlord, id, props.newFloorPlan);
router.post(
  '/units/:id/floor-plans',
  landlord,
  id,
  validate(floorPlanSchema, { view: props.newFloorPlanInvalid }),
  props.createFloorPlan,
);
router.get('/floor-plans/:id/edit', landlord, id, props.editFloorPlan);
router.post(
  '/floor-plans/:id',
  landlord,
  id,
  validate(floorPlanSchema, { view: props.editFloorPlanInvalid }),
  props.updateFloorPlan,
);

// Floor plan images (A4). The owner sets, replaces, or removes one image per floor
// plan; the owner, admins, and students who may see the unit's listing can load it.
// Upload order: landlord? → valid id → their floor plan? → under the upload limit? →
// only then read the file.
router.post(
  '/floor-plans/:id/image',
  landlord,
  id,
  floorPlanImages.checkCanSet,
  uploadLimit, // shares the 30-per-hour limit with photos
  receiveImageUpload('image'),
  floorPlanImages.create,
);
router.post('/floor-plans/:id/image/delete', landlord, id, floorPlanImages.remove);
router.get('/floor-plans/:id/image', id, floorPlanImages.show);

// Listings (A3). A listing advertises one unit and goes draft → submitted →
// approved (or returned with a comment, or rejected) → archived. The rules are in
// services/listing.workflow.js; services/listing.service.js checks ownership and
// decides what each person sees (students: APPROVED only; anyone else's: 404).
// Landlords (pending ones too) create and edit drafts of their OWN units, but
// SUBMITTING needs an ACTIVE account. Only admins review. Students only read.
// (Student subleases, B6 part 2, will open the landlord routes to students.)
const listingId = validate(listingIdParams, { source: 'params' });
const listingForm = (view) => validate(listingSchema, { view });
const browseFilters = validate(browseQuery, { source: 'query' });
/** The middleware for one move: who may call it, then ids, then the body, then the handler. */
const listingMove = (slug, ...guards) => [
  ...guards,
  listingId,
  validate(LISTING_MOVE_BODIES[slug], { view: listings.moveInvalid }),
  listings.moveHandler(slug),
];

// Every role may open the list and a listing; the service filters what each one gets.
// Students can narrow the list (price per person, people it fits, miles from SCU).
router.get(
  '/listings',
  validate(browseQuery, { source: 'query', view: listings.browseInvalid }),
  listings.index,
);
router.get('/api/listings', browseFilters, listings.apiIndex);
// The map's pins: the same rows and filters as the list, for students.
router.get('/api/map/listings', requireRole('STUDENT'), browseFilters, listings.apiMap);
router.get(
  '/map',
  requireRole('STUDENT'),
  validate(browseQuery, { source: 'query', view: listings.mapInvalid }),
  listings.map,
);
router.get('/listings/:id', listingId, listings.show);
router.get('/api/listings/:id', listingId, listings.apiShow);

router.get('/units/:id/listings/new', landlord, id, listings.newListing);
router.post('/units/:id/listings', landlord, id, listingForm(listings.newInvalid), listings.create);
router.get('/listings/:id/edit', landlord, listingId, listings.edit);
router.post(
  '/listings/:id',
  landlord,
  listingId,
  listingForm(listings.editInvalid),
  listings.update,
);
router.post(
  ['/listings/:id/submit', '/api/listings/:id/submit'],
  ...listingMove('submit', landlord, requireActiveAccount),
);
router.post(
  ['/listings/:id/archive', '/api/listings/:id/archive'],
  ...listingMove('archive', landlordOrAdmin),
);

// Saved listings (A6): a student's own bookmarks. Students only; the service
// checks the listing is one they may see (404) and filters every query by their id.
router.get('/saved', requireRole('STUDENT'), saved.index);
router.get('/api/saved', requireRole('STUDENT'), saved.apiIndex);
router.post('/saved/remove-unavailable', requireRole('STUDENT'), saved.removeUnavailable);
router.post('/listings/:id/save', requireRole('STUDENT'), listingId, saved.save);
router.post(
  '/listings/:id/unsave',
  requireRole('STUDENT'),
  listingId,
  validate(unsaveBody),
  saved.unsave,
);

// Listing photos (A4). The owner adds or removes them while the listing is editable;
// anyone who may see the listing may load a photo (photo.service.js filters in the
// query, so everyone else gets 404). Upload order: landlord? → valid id → may this
// landlord add a photo here? → under the upload limit? → only then read the file into
// memory (≤ 5 MB) → save.
const photoId = validate(photoIdParams, { source: 'params' });
router.post(
  '/listings/:id/photos',
  landlord,
  listingId,
  photos.checkCanAdd,
  uploadLimit, // 30 per landlord per hour, before the file is read
  receiveImageUpload('photo'),
  photos.create,
);
router.post('/listings/:id/photos/:photoId/delete', landlord, photoId, photos.remove);
router.get('/listings/:id/photos/:photoId', photoId, photos.show);

// The admin review queue: approve, return with a comment, or reject.
router.get('/admin/listings', adminOnly, listings.queue);
router.get('/api/admin/listings', adminOnly, listings.apiQueue);
for (const slug of ['approve', 'request-changes', 'reject']) {
  router.post(
    [`/admin/listings/:id/${slug}`, `/api/admin/listings/:id/${slug}`],
    ...listingMove(slug, adminOnly),
  );
}

// Roommate groups (B1). Only students use these routes; admins may VIEW any group.
// Landlords get 403 from requireRole. Membership checks (404 for strangers,
// 403 for non-owners) happen in services/group.service.js.
const student = requireRole('STUDENT');
const studentOrAdmin = requireRole('STUDENT', 'ADMIN');
const groupId = validate(groupIdParams, { source: 'params' });

router.get('/groups', student, groups.index);
router.get('/api/groups', student, groups.apiIndex);
router.post(
  '/groups',
  student,
  validate(createGroupSchema, { view: groups.createInvalid }),
  groups.create,
);
router.get('/groups/:id', studentOrAdmin, groupId, groups.show);
router.get('/api/groups/:id', studentOrAdmin, groupId, groups.apiShow);
router.post(
  '/groups/:id/invites',
  student,
  groupId,
  validate(inviteSchema, { view: groups.groupFormInvalid }),
  groups.invite,
);
router.post(
  '/groups/:id/invites/:inviteId/cancel',
  student,
  validate(groupInviteParams, { source: 'params' }),
  groups.cancelInvite,
);
router.post(
  '/groups/:id/transfer',
  student,
  groupId,
  validate(transferSchema, { view: groups.groupFormInvalid }),
  groups.transfer,
);
router.post('/groups/:id/leave', student, groupId, groups.leave);
router.post(
  '/invites/:inviteId/accept',
  student,
  validate(inviteIdParams, { source: 'params' }),
  groups.acceptInvite,
);
router.post(
  '/invites/:inviteId/decline',
  student,
  validate(inviteIdParams, { source: 'params' }),
  groups.declineInvite,
);

// Cost calculator (B2). Students only (landlords and admins get 403). Each
// student only ever sees their own estimates: the service filters by user id,
// so anyone else's estimate is a 404.
const estimateId = validate(estimateIdParams, { source: 'params' });

router.get('/costs', student, validate(costsIndexQuery, { source: 'query' }), costs.index);
// Before '/costs/:id', so "compare" isn't read as an estimate id.
router.get(
  '/costs/compare',
  student,
  validate(compareQuery, { source: 'query', view: costs.compareInvalid }),
  costs.compare,
);
router.get('/api/costs', student, costs.apiIndex);
router.post(
  '/costs',
  student,
  validate(createEstimateSchema, { view: costs.createInvalid }),
  costs.create,
);
router.get('/costs/:id', student, estimateId, costs.show);
router.get('/api/costs/:id', student, estimateId, costs.apiShow);
router.post('/costs/:id/delete', student, estimateId, costs.remove);

// AI lease summaries. Students only; each student sees only their own summaries
// (the service filters by user id, so anyone else's is a 404). Upload order:
// AI on? → per-student and per-IP rate limits → site-wide daily cap (counted in the
// database) → read the file into memory (≤ 5 MB) → really a PDF? → AI. The limits run
// before the file is read, so over-limit requests never buffer 5 MB. Only uploads that
// pass the PDF check stay counted (see rateLimit.js).
const leaseId = validate(leaseIdParams, { source: 'params' });

router.get('/leases', student, leases.index);
router.post(
  '/leases',
  student,
  leases.requireAiEnabled,
  leaseSummaryLimit,
  leaseDailyCap,
  receiveLeaseUpload,
  requirePdf,
  leases.create,
);
router.get('/leases/:id', student, leaseId, leases.show);
router.get('/api/leases/:id', student, leaseId, leases.apiShow);
router.post('/leases/:id/delete', student, leaseId, leases.remove);

// Group applications (B3 part 2). Students apply and make the group's moves;
// the unit's landlord (ACTIVE accounts only) makes the landlord's moves; admins
// can view but every action is 403. Membership and ownership are checked in
// services/application.service.js (anyone else gets 404). Each move is checked
// against the rules in application.workflow.js.
const anyRole = requireRole('STUDENT', 'LANDLORD', 'ADMIN');
const appId = validate(applicationIdParams, { source: 'params' });
const unitId = validate(unitIdParams, { source: 'params' });
const activeLandlord = [landlord, requireActiveAccount];

router.get('/units/:id/apply', student, unitId, applications.applyPage);
router.post('/units/:id/apply', student, unitId, validate(applyBody), applications.apply);
router.post(
  '/api/units/:id/applications',
  student,
  unitId,
  validate(applyBody),
  applications.apply,
);

router.get('/applications', student, applications.index);
router.get('/api/applications', student, applications.apiIndex);
router.get('/applications/:id', anyRole, appId, applications.show);
router.get('/api/applications/:id', anyRole, appId, applications.apiShow);

router.get('/units/:id/applications', landlordOrAdmin, unitId, applications.unitIndex);
router.get('/api/units/:id/applications', landlordOrAdmin, unitId, applications.apiUnitIndex);

// Accepting an offer (B5): its own route, because it leases the unit and closes
// the other open applications in one locked transaction. Students only.
const acceptBody = validate(z.object({}));
router.post('/applications/:id/accept', student, appId, acceptBody, applications.accept);
router.post('/api/applications/:id/accept', student, appId, acceptBody, applications.accept);

for (const [slug, def] of Object.entries(MOVES)) {
  const who = def.actor === 'GROUP_MEMBER' ? [student] : activeLandlord;
  const chain = [...who, appId, validate(MOVE_BODIES[slug]), applications.moveHandler(slug)];
  router.post(`/applications/:id/${slug}`, ...chain);
  router.post(`/api/applications/:id/${slug}`, ...chain);
}

// In-app notifications (B6 part 1). Every role has its own; the service filters
// by the logged-in user's id, so anyone else's notification is a 404.
// `read-all` is registered before `:id` so it isn't read as an id.
const notificationId = validate(notificationIdParams, { source: 'params' });
const noBody = validate(emptyBody);

router.get('/notifications', notifications.index);
router.get('/api/notifications', notifications.apiIndex);
router.post('/notifications/read-all', noBody, notifications.markAllRead);
router.post('/api/notifications/read-all', noBody, notifications.markAllRead);
router.post('/notifications/:id/read', notificationId, noBody, notifications.markRead);
router.post('/api/notifications/:id/read', notificationId, noBody, notifications.markRead);

export default router;
