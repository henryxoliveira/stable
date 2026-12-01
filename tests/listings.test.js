/**
 * Listings (A3): a landlord's drafts, the review workflow (submit → an admin
 * approves, returns it with a comment, or rejects → archive), who can see what
 * (students: APPROVED only, filtered in the query), invalid input, races, the
 * audit trail, notifications, and how listings gate applications.
 * Each person() is a separate browser with its own session.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from './helpers/db.js';
import { newAgent, postForm } from './helpers/http.js';
import {
  MISSING_ID,
  act,
  applyAs,
  events as applicationEvents,
  makeGroup,
  makeListing,
  makeUnit,
  person,
} from './helpers/applications.js';
import { formatDateOnly } from '../src/utils/time.js';

beforeEach(resetDb);

const LISTING = {
  title: 'Sunny 2-bedroom near campus',
  description: 'Bright corner unit. Laundry in the building.',
  availableFrom: '2027-09-01',
  leaseMonths: '12',
};

// --- helpers -----------------------------------------------------------------

/** Lena (an ACTIVE landlord) with one unit that has no listing yet, Ada (admin), Sam (student). */
async function cast() {
  const [lena, ada, sam] = await Promise.all([
    person('lena@example.com', 'LANDLORD'),
    person('ada@scu.edu', 'ADMIN'),
    person('sam@scu.edu', 'STUDENT'),
  ]);
  const unit = await makeUnit(lena.user.id, { listed: false });
  return { lena, ada, sam, unit };
}

/** A page each role can load to get its CSRF token for browser-style form posts. */
const TOKEN_PAGE = {
  LANDLORD: '/dashboard/landlord',
  ADMIN: '/dashboard/admin',
  STUDENT: '/applications',
};
/** POST an HTML form the way a browser would (the person's `post` sends JSON instead). */
const form = (p, path, fields = {}) =>
  postForm(p.agent, path, fields, { tokenFrom: TOKEN_PAGE[p.user.role] });

async function createListing(landlord, unitId, overrides = {}) {
  const res = await landlord.post(`/units/${unitId}/listings`, { ...LISTING, ...overrides });
  expect(res.status).toBe(201);
  return res.body.listing.id;
}

/** The landlord's (or, for archive, an admin's) move on a listing. */
const move = (p, id, slug, body = {}) => p.post(`/listings/${id}/${slug}`, body);
/** An admin's decision on a submitted listing. */
const decide = (admin, id, slug, body = {}) => admin.post(`/admin/listings/${id}/${slug}`, body);

const statusOf = async (id) => (await prisma.listing.findUnique({ where: { id } })).status;
const eventsOf = (listingId) =>
  prisma.listingEvent.findMany({
    where: { listingId },
    orderBy: { createdAt: 'asc' },
    include: { actor: true },
  });

/** Take a new listing for `unit` to SUBMITTED or APPROVED through the real routes. */
async function listingAt(status, { lena, ada, unit }) {
  const id = await createListing(lena, unit.id);
  expect((await move(lena, id, 'submit')).status).toBe(200);
  if (status === 'APPROVED') expect((await decide(ada, id, 'approve')).status).toBe(200);
  return id;
}

/** Every notification, as "recipient TYPE", sorted. */
async function noticesFrom(fn) {
  await prisma.notification.deleteMany();
  await fn();
  const rows = await prisma.notification.findMany({ include: { user: true } });
  return rows
    .map((n) => ({ to: n.user.email, type: n.type, link: n.link, message: n.message }))
    .sort((a, b) => a.to.localeCompare(b.to) || a.type.localeCompare(b.type));
}
const who = (notices) => notices.map((n) => `${n.to} ${n.type}`);

// --- drafts ------------------------------------------------------------------

describe('a landlord drafts a listing', () => {
  it('creates a draft through the form; the listing page and "My listings" show it', async () => {
    const { lena, unit } = await cast();

    const newPage = await lena.get(`/units/${unit.id}/listings/new`);
    expect(newPage.status).toBe(200);
    expect(newPage.text).toContain('Franklin House');

    const res = await form(lena, `/units/${unit.id}/listings`, LISTING);
    expect(res.status).toBe(302);
    const id = res.headers.location.split('/').pop();
    expect(res.headers.location).toBe(`/listings/${id}`);

    const saved = await prisma.listing.findUnique({ where: { id } });
    expect(saved).toMatchObject({
      unitId: unit.id,
      status: 'DRAFT',
      title: LISTING.title,
      description: LISTING.description,
      leaseMonths: 12,
      submittedAt: null,
    });
    expect(saved.availableFrom.toISOString()).toBe('2027-09-01T00:00:00.000Z');

    // Creating the draft is the first row of the audit trail.
    const trail = await eventsOf(id);
    expect(trail).toHaveLength(1);
    expect(trail[0]).toMatchObject({
      actorType: 'OWNER',
      fromStatus: null,
      toStatus: 'DRAFT',
      comment: null,
    });
    expect(trail[0].actor.email).toBe('lena@example.com');

    const page = await lena.get(`/listings/${id}`);
    expect(page.status).toBe(200);
    for (const text of [LISTING.title, 'Draft', 'Sep 1, 2027', '12 months', 'Submit for review']) {
      expect(page.text, text).toContain(text);
    }
    expect((await lena.get('/listings')).text).toContain(LISTING.title);
  });

  it('JSON: returns the listing with a plain date, its status label, and the moves on offer', async () => {
    const { lena, unit } = await cast();
    const res = await lena.post(`/units/${unit.id}/listings`, { ...LISTING, leaseMonths: 9 });
    expect(res.status).toBe(201);
    expect(res.body.listing).toMatchObject({
      status: 'DRAFT',
      statusLabel: 'Draft',
      title: LISTING.title,
      availableFrom: '2027-09-01',
      leaseMonths: 9,
    });
    expect(res.body.listing.unit).toMatchObject({ id: unit.id, label: '2B', rentCents: 400000 });
    expect(res.body.listing.viewer).toMatchObject({ role: 'OWNER', canEdit: true });
    expect(res.body.listing.viewer.moves.map((m) => m.slug)).toEqual(['submit']);
  });

  it('a pending landlord can draft and edit, but not submit (403 ACCOUNT_PENDING)', async () => {
    const pat = await person('pat@example.com', 'LANDLORD', 'PENDING');
    const unit = await makeUnit(pat.user.id, { listed: false });
    const id = await createListing(pat, unit.id);
    const edit = await pat.post(`/listings/${id}`, { ...LISTING, title: 'A better title' });
    expect(edit.status).toBe(200);

    const res = await move(pat, id, 'submit');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_PENDING');
    expect(await statusOf(id)).toBe('DRAFT');

    // The page says why there is no submit button yet.
    const page = await pat.get(`/listings/${id}`);
    expect(page.text).toContain('once an admin approves your account');
    expect(page.text).not.toContain(`action="/listings/${id}/submit"`);
  });

  it('one live listing per unit: a second is refused until the first is rejected or archived', async () => {
    const w = await cast();
    const first = await createListing(w.lena, w.unit.id);

    const again = await w.lena.post(`/units/${w.unit.id}/listings`, LISTING);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({
      code: 'LISTING_EXISTS',
      details: { listingId: first },
    });
    // The "new listing" page sends the landlord to the one that exists.
    const newPage = await w.lena.get(`/units/${w.unit.id}/listings/new`);
    expect(newPage.status).toBe(302);
    expect(newPage.headers.location).toBe(`/listings/${first}`);

    // Rejected: the unit can be listed again.
    await move(w.lena, first, 'submit');
    expect((await decide(w.ada, first, 'reject')).status).toBe(200);
    const second = await listingAt('APPROVED', w);
    expect((await w.lena.post(`/units/${w.unit.id}/listings`, LISTING)).status).toBe(409);

    // Archived: and again.
    expect((await move(w.lena, second, 'archive')).status).toBe(200);
    await createListing(w.lena, w.unit.id);
    expect(await prisma.listing.count({ where: { unitId: w.unit.id } })).toBe(3);
  });

  it('race ×5: two "create listing" requests for one unit at the same moment, exactly one wins', async () => {
    const { lena } = await cast();
    for (let round = 1; round <= 5; round += 1) {
      const unit = await makeUnit(lena.user.id, { listed: false });
      const [a, b] = await Promise.all([
        lena.post(`/units/${unit.id}/listings`, LISTING),
        lena.post(`/units/${unit.id}/listings`, LISTING),
      ]);
      const label = `round ${round}: ${a.status}, ${b.status}`;
      expect([a.status, b.status].sort(), label).toEqual([201, 409]);
      expect([a, b].find((r) => r.status === 409).body.error.code, label).toBe('LISTING_EXISTS');
      expect(await prisma.listing.count({ where: { unitId: unit.id } }), label).toBe(1);
    }
  });

  it('a leased unit cannot be listed', async () => {
    const { lena } = await cast();
    const leased = await makeUnit(lena.user.id, { listed: false, status: 'LEASED' });
    const res = await lena.post(`/units/${leased.id}/listings`, LISTING);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('UNIT_NOT_AVAILABLE');
    expect(await prisma.listing.count()).toBe(0);
  });

  it('the owner edits a draft: the edit page shows the saved values, and changes are saved', async () => {
    const { lena, unit } = await cast();
    const id = await createListing(lena, unit.id);

    const editPage = await lena.get(`/listings/${id}/edit`);
    expect(editPage.status).toBe(200);
    expect(editPage.text).toContain(`value="${LISTING.title}"`);
    expect(editPage.text).toContain('value="2027-09-01"');
    expect(editPage.text).toContain(LISTING.description);

    const res = await form(lena, `/listings/${id}`, {
      ...LISTING,
      title: 'Quiet 2-bedroom',
      availableFrom: '2027-06-15',
      leaseMonths: '9',
    });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/listings/${id}`);

    const saved = await prisma.listing.findUnique({ where: { id } });
    expect(saved).toMatchObject({ title: 'Quiet 2-bedroom', leaseMonths: 9, status: 'DRAFT' });
    expect(saved.availableFrom.toISOString().slice(0, 10)).toBe('2027-06-15');
    expect(await eventsOf(id)).toHaveLength(1); // editing isn't a status change
  });
});

// --- invalid input ---------------------------------------------------------------

describe('invalid input', () => {
  it.each([
    ['a blank title', { title: '   ' }, 'title'],
    ['a title over 80 characters', { title: 'x'.repeat(81) }, 'title'],
    ['a blank description', { description: '' }, 'description'],
    ['a description over 2000 characters', { description: 'x'.repeat(2001) }, 'description'],
    ['a date that is not on the calendar', { availableFrom: '2027-02-30' }, 'availableFrom'],
    ['a date in another format', { availableFrom: '09/01/2027' }, 'availableFrom'],
    ['a date with a time', { availableFrom: '2027-09-01T10:00:00Z' }, 'availableFrom'],
    ['no date', { availableFrom: '' }, 'availableFrom'],
    ['a date before 2000', { availableFrom: '1999-12-31' }, 'availableFrom'],
    ['a lease of 0 months', { leaseMonths: 0 }, 'leaseMonths'],
    ['a lease of 25 months', { leaseMonths: 25 }, 'leaseMonths'],
    ['a lease of 2.5 months', { leaseMonths: '2.5' }, 'leaseMonths'],
    ['a lease that is not a number', { leaseMonths: 'a year' }, 'leaseMonths'],
  ])('%s is refused (400) and nothing is saved', async (_, overrides, field) => {
    const { lena, unit } = await cast();
    const res = await lena.post(`/units/${unit.id}/listings`, { ...LISTING, ...overrides });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.error.details)).toEqual([field]);
    expect(await prisma.listing.count()).toBe(0);
  });

  it('the form is shown again with the messages and what was typed', async () => {
    const { lena, unit } = await cast();
    const res = await form(lena, `/units/${unit.id}/listings`, {
      ...LISTING,
      title: '',
      leaseMonths: '40',
    });
    expect(res.status).toBe(400);
    expect(res.text).toContain('Title is required.');
    expect(res.text).toContain('Lease length must be at most 24.');
    expect(res.text).toContain('value="40"');
    expect(res.text).toContain(LISTING.description);
    expect(await prisma.listing.count()).toBe(0);
  });

  it('a missing date gets its own message; Windows line breaks are stored as plain ones', async () => {
    const { lena, unit } = await cast();
    const page = await form(lena, `/units/${unit.id}/listings`, { ...LISTING, availableFrom: '' });
    expect(page.status).toBe(400);
    expect(page.text).toContain('Choose the first day the unit is available.');

    // A browser sends each line break in a textarea as "\r\n"; it must count (and be saved) as one character.
    const twoThousand = `${'x'.repeat(999)}\r\n${'y'.repeat(1000)}`;
    const id = await createListing(lena, unit.id, { description: twoThousand });
    const saved = await prisma.listing.findUnique({ where: { id } });
    expect(saved.description).toBe(`${'x'.repeat(999)}\n${'y'.repeat(1000)}`);
  });

  it('an id typed in capitals works like any other (no crash)', async () => {
    const w = await cast();
    const id = await createListing(w.lena, w.unit.id);
    const upper = id.toUpperCase();
    expect((await w.lena.get(`/api/listings/${upper}`)).body.listing.id).toBe(id);
    expect((await w.lena.post(`/listings/${upper}`, LISTING)).status).toBe(200);
    expect((await move(w.lena, upper, 'submit')).status).toBe(200);
    expect((await decide(w.ada, upper, 'approve')).body.listing.status).toBe('APPROVED');
    expect((await w.sam.get(`/listings/${upper}`)).status).toBe(200);
  });

  it('editing with bad input changes nothing', async () => {
    const { lena, unit } = await cast();
    const id = await createListing(lena, unit.id);
    const res = await lena.post(`/listings/${id}`, { ...LISTING, title: '' });
    expect(res.status).toBe(400);
    const page = await form(lena, `/listings/${id}`, { ...LISTING, availableFrom: 'soon' });
    expect(page.status).toBe(400);
    expect(page.text).toContain('Enter a real date, like 2027-09-01.');
    expect((await prisma.listing.findUnique({ where: { id } })).title).toBe(LISTING.title);
  });

  it('a comment over 500 characters is refused; bad ids are 400 and unknown ids 404', async () => {
    const w = await cast();
    const id = await listingAt('SUBMITTED', w);
    const long = { comment: 'x'.repeat(501) };
    expect((await decide(w.ada, id, 'request-changes', long)).status).toBe(400);
    expect((await decide(w.ada, id, 'reject', long)).status).toBe(400);
    expect(await statusOf(id)).toBe('SUBMITTED');

    expect((await w.lena.get('/listings/not-a-uuid')).status).toBe(400);
    expect((await w.lena.get(`/listings/${MISSING_ID}`)).status).toBe(404);
    expect((await w.lena.post(`/units/${MISSING_ID}/listings`, LISTING)).status).toBe(404);
    expect((await move(w.lena, MISSING_ID, 'submit')).status).toBe(404);
    expect((await decide(w.ada, MISSING_ID, 'approve')).status).toBe(404);
    expect((await decide(w.ada, 'nope', 'approve')).status).toBe(400);
  });
});

// --- the review workflow -----------------------------------------------------------

describe('the review workflow', () => {
  it('draft → submitted → changes requested → revised → resubmitted → approved, with the full audit trail', async () => {
    const { lena, ada, sam, unit } = await cast();
    const id = await createListing(lena, unit.id);

    // The landlord submits it.
    const submitted = await move(lena, id, 'submit');
    expect(submitted.status).toBe(200);
    expect(submitted.body.listing).toMatchObject({
      status: 'SUBMITTED',
      statusLabel: 'Waiting for review',
    });
    expect(submitted.body.listing.viewer).toMatchObject({ canEdit: false, moves: [] });
    const firstSubmit = (await prisma.listing.findUnique({ where: { id } })).submittedAt;
    expect(firstSubmit).toBeInstanceOf(Date);

    // It is in the admin's queue (API, page, and the dashboard count)...
    const queue = await ada.get('/api/admin/listings');
    expect(queue.status).toBe(200);
    expect(queue.body.listings.map((l) => l.id)).toEqual([id]);
    expect(queue.body.listings[0]).toMatchObject({
      title: LISTING.title,
      ownerEmail: 'lena@example.com',
    });
    expect((await ada.get('/admin/listings')).text).toContain(LISTING.title);
    expect((await ada.get('/dashboard/admin')).text).toContain('1 listing waiting for review');
    // ...and still invisible to students.
    expect((await sam.get(`/listings/${id}`)).status).toBe(404);

    // The admin returns it. A comment is required.
    const noComment = await decide(ada, id, 'request-changes', { comment: '   ' });
    expect(noComment.status).toBe(400);
    expect(noComment.body.error.details).toEqual({ comment: 'Tell the landlord what to change.' });
    expect(await statusOf(id)).toBe('SUBMITTED');
    const returned = await decide(ada, id, 'request-changes', {
      comment: 'Say whether pets are allowed.',
    });
    expect(returned.status).toBe(200);
    expect(returned.body.listing.status).toBe('CHANGES_REQUESTED');
    expect((await ada.get('/api/admin/listings')).body.listings).toEqual([]);

    // The landlord sees the comment, revises, and resubmits.
    const page = await lena.get(`/listings/${id}`);
    expect(page.text).toContain('Changes requested');
    expect(page.text).toContain('Say whether pets are allowed.');
    expect((await lena.get(`/listings/${id}/edit`)).text).toContain(
      'Say whether pets are allowed.',
    );
    const revised = await lena.post(`/listings/${id}`, {
      ...LISTING,
      description: 'Bright corner unit. No pets.',
    });
    expect(revised.status).toBe(200);
    expect((await move(lena, id, 'submit')).body.listing.status).toBe('SUBMITTED');
    const secondSubmit = (await prisma.listing.findUnique({ where: { id } })).submittedAt;
    expect(secondSubmit.getTime()).toBeGreaterThan(firstSubmit.getTime());

    // The admin approves it: now students can see it.
    const approved = await decide(ada, id, 'approve');
    expect(approved.status).toBe(200);
    expect(approved.body.listing.status).toBe('APPROVED');
    expect((await sam.get(`/listings/${id}`)).status).toBe(200);

    const trail = (await eventsOf(id)).map((e) => [
      e.actor.email,
      e.actorType,
      e.fromStatus,
      e.toStatus,
      e.comment,
    ]);
    expect(trail).toEqual([
      ['lena@example.com', 'OWNER', null, 'DRAFT', null],
      ['lena@example.com', 'OWNER', 'DRAFT', 'SUBMITTED', null],
      ['ada@scu.edu', 'ADMIN', 'SUBMITTED', 'CHANGES_REQUESTED', 'Say whether pets are allowed.'],
      ['lena@example.com', 'OWNER', 'CHANGES_REQUESTED', 'SUBMITTED', null],
      ['ada@scu.edu', 'ADMIN', 'SUBMITTED', 'APPROVED', null],
    ]);

    // The landlord's page shows that history; the old comment is no longer a banner.
    const after = (await lena.get(`/listings/${id}`)).text;
    expect(after).toContain('Waiting for review → Approved');
    expect(after).toContain('Draft → Waiting for review');
    expect(after).not.toContain('class="alert"');
    // The admin's "recent decisions" list has both decisions.
    const adminPage = (await ada.get('/admin/listings')).text;
    expect(adminPage).toContain('Nothing is waiting');
    expect(adminPage).toContain('Say whether pets are allowed.');
  });

  it('a rejection (with its reason) is final: no editing or resubmitting, but the unit can be listed again', async () => {
    const w = await cast();
    const id = await listingAt('SUBMITTED', w);
    const res = await decide(w.ada, id, 'reject', { comment: 'This address is not a rental.' });
    expect(res.status).toBe(200);
    expect(res.body.listing.status).toBe('REJECTED');

    const page = await w.lena.get(`/listings/${id}`);
    expect(page.text).toContain('This address is not a rental.');
    expect(page.text).not.toContain('Submit for review');

    const edit = await w.lena.post(`/listings/${id}`, LISTING);
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('LISTING_NOT_EDITABLE');
    const resubmit = await move(w.lena, id, 'submit');
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.error.code).toBe('FINAL_STATE');
    expect(await statusOf(id)).toBe('REJECTED');

    await createListing(w.lena, w.unit.id); // a fresh start for the same unit
  });

  it('archive: the landlord or an admin takes an approved listing down, and students stop seeing it', async () => {
    const w = await cast();
    const id = await listingAt('APPROVED', w);
    expect((await w.sam.get('/api/listings')).body.listings.map((l) => l.id)).toEqual([id]);

    const res = await move(w.lena, id, 'archive');
    expect(res.status).toBe(200);
    expect(res.body.listing.status).toBe('ARCHIVED');
    expect((await w.sam.get('/api/listings')).body.listings).toEqual([]);
    expect((await w.sam.get(`/listings/${id}`)).status).toBe(404);

    // An admin archives the next one, with a note the landlord can read.
    const second = await listingAt('APPROVED', w);
    const byAdmin = await move(w.ada, second, 'archive', {
      comment: 'Reported as already rented.',
    });
    expect(byAdmin.status).toBe(200);
    expect((await eventsOf(second)).at(-1)).toMatchObject({
      actorType: 'ADMIN',
      fromStatus: 'APPROVED',
      toStatus: 'ARCHIVED',
      comment: 'Reported as already rented.',
    });
    expect((await w.lena.get(`/listings/${second}`)).text).toContain('Reported as already rented.');
  });

  it("illegal moves are refused with the workflow's reason, and nothing changes", async () => {
    const { lena, ada, unit } = await cast();
    const id = await createListing(lena, unit.id);

    // A draft: an admin can't decide it, and it can't be archived.
    for (const slug of ['approve', 'reject', 'request-changes']) {
      const res = await decide(ada, id, slug, { comment: 'x' });
      expect(res.status, slug).toBe(409);
      expect(res.body.error.code, slug).toBe('ILLEGAL_TRANSITION');
    }
    expect((await move(lena, id, 'archive')).body.error.code).toBe('ILLEGAL_TRANSITION');
    expect(await statusOf(id)).toBe('DRAFT');

    // Waiting for review: the text is frozen, and it can't be submitted twice.
    await move(lena, id, 'submit');
    const edit = await lena.post(`/listings/${id}`, { ...LISTING, title: 'Sneaky edit' });
    expect(edit.status).toBe(409);
    expect(edit.body.error).toMatchObject({
      code: 'LISTING_NOT_EDITABLE',
      message: "This listing is waiting for review, so it can't be edited.",
    });
    expect((await lena.get(`/listings/${id}/edit`)).status).toBe(409);
    expect((await move(lena, id, 'submit')).status).toBe(409);

    // Approved: it can't be decided again or edited.
    await decide(ada, id, 'approve');
    expect((await decide(ada, id, 'approve')).status).toBe(409);
    expect((await decide(ada, id, 'reject')).status).toBe(409);
    expect((await lena.post(`/listings/${id}`, LISTING)).status).toBe(409);

    const saved = await prisma.listing.findUnique({ where: { id } });
    expect(saved).toMatchObject({ status: 'APPROVED', title: LISTING.title });
    expect(await eventsOf(id)).toHaveLength(3); // created, submitted, approved
  });

  it('race ×5: two admins decide the same listing at the same moment, exactly one decision stands', async () => {
    const w = await cast();
    const bea = await person('bea@scu.edu', 'ADMIN');
    for (let round = 1; round <= 5; round += 1) {
      const unit = await makeUnit(w.lena.user.id, { listed: false });
      const id = await listingAt('SUBMITTED', { ...w, unit });
      const [a, b] = await Promise.all([
        decide(w.ada, id, 'approve'),
        decide(bea, id, 'reject', { comment: 'No.' }),
      ]);
      const label = `round ${round}: approve ${a.status}, reject ${b.status}`;
      expect([a.status, b.status].sort(), label).toEqual([200, 409]);
      expect(await statusOf(id), label).toBe(a.status === 200 ? 'APPROVED' : 'REJECTED');
      const decisions = (await eventsOf(id)).filter((e) => e.actorType === 'ADMIN');
      expect(decisions, label).toHaveLength(1);
    }
  });

  it('the queue is first come, first served: the oldest submission is first', async () => {
    const w = await cast();
    const ids = [];
    for (const label of ['A', 'B', 'C']) {
      const unit = await makeUnit(w.lena.user.id, { listed: false, label });
      ids.push(await listingAt('SUBMITTED', { ...w, unit }));
    }
    const queue = async () =>
      (await w.ada.get('/api/admin/listings')).body.listings.map((l) => l.id);
    expect(await queue()).toEqual(ids);

    // A is returned and resubmitted, so it goes to the back of the line.
    await decide(w.ada, ids[0], 'request-changes', { comment: 'Add the lease length.' });
    await move(w.lena, ids[0], 'submit');
    expect(await queue()).toEqual([ids[1], ids[2], ids[0]]);
  });

  it('HTML forms: buttons redirect; a missing comment or a stale click shows the page again with the reason', async () => {
    const { lena, ada, unit } = await cast();
    const id = await createListing(lena, unit.id);

    const submit = await form(lena, `/listings/${id}/submit`);
    expect(submit.status).toBe(302);
    expect(submit.headers.location).toBe(`/listings/${id}`);

    const missing = await form(ada, `/admin/listings/${id}/request-changes`, { comment: '' });
    expect(missing.status).toBe(400);
    expect(missing.text).toContain('Tell the landlord what to change.');
    expect(missing.text).toContain(LISTING.title); // the listing page, shown again
    expect(await statusOf(id)).toBe('SUBMITTED');

    const approve = await form(ada, `/admin/listings/${id}/approve`);
    expect(approve.status).toBe(302);
    expect(approve.headers.location).toBe('/admin/listings');

    // The same button clicked again from an old tab.
    const stale = await form(ada, `/admin/listings/${id}/approve`);
    expect(stale.status).toBe(409);
    expect(stale.text).toMatch(/A listing can(&#39;|')t go from/);

    const archive = await form(ada, `/listings/${id}/archive`, { comment: 'Taken down.' });
    expect(archive.status).toBe(302);
    expect(archive.headers.location).toBe(`/listings/${id}`);
    expect(await statusOf(id)).toBe('ARCHIVED');
  });
});

// --- who can see and do what -----------------------------------------------------

describe('who can see what', () => {
  /** One listing in every status, each on its own unit, inserted directly. */
  async function oneOfEach(ownerId) {
    const ids = {};
    for (const status of [
      'DRAFT',
      'SUBMITTED',
      'CHANGES_REQUESTED',
      'APPROVED',
      'REJECTED',
      'ARCHIVED',
    ]) {
      const unit = await makeUnit(ownerId, { listed: false, label: status });
      ids[status] = (await makeListing(unit.id, { status, title: `Title ${status}` })).id;
    }
    return ids;
  }

  it('students see APPROVED listings only: every other status is a 404 and missing from the list', async () => {
    const { lena, ada, sam } = await cast();
    const ids = await oneOfEach(lena.user.id);

    const list = await sam.get('/api/listings');
    expect(list.status).toBe(200);
    expect(list.body.listings.map((l) => l.id)).toEqual([ids.APPROVED]);
    const page = await sam.get('/listings');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Title APPROVED');

    for (const status of Object.keys(ids).filter((s) => s !== 'APPROVED')) {
      expect(page.text, status).not.toContain(`Title ${status}`);
      expect((await sam.get(`/listings/${ids[status]}`)).status, status).toBe(404);
      expect((await sam.get(`/api/listings/${ids[status]}`)).status, status).toBe(404);
    }
    expect((await sam.get(`/listings/${ids.APPROVED}`)).status).toBe(200);

    // The landlord and the admin see all six.
    expect((await lena.get('/api/listings')).body.listings).toHaveLength(6);
    expect((await ada.get('/api/listings')).body.listings).toHaveLength(6);
    expect((await ada.get('/listings')).text).toContain('Title DRAFT');
  });

  it('a student gets the public details only: no review history, comments, or landlord email', async () => {
    const w = await cast();
    const id = await listingAt('SUBMITTED', w);
    await decide(w.ada, id, 'request-changes', { comment: 'INTERNAL-NOTE' });
    await move(w.lena, id, 'submit');
    await decide(w.ada, id, 'approve');

    const res = await w.sam.get(`/api/listings/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.listing).not.toHaveProperty('events');
    expect(res.body.listing).not.toHaveProperty('ownerEmail');
    expect(res.body.listing.viewer).toEqual({
      role: 'STUDENT',
      canEdit: false,
      canApply: true,
      moves: [],
    });
    const list = await w.sam.get('/api/listings');
    const page = await w.sam.get(`/listings/${id}`);
    for (const text of [JSON.stringify(res.body), JSON.stringify(list.body), page.text]) {
      expect(text).not.toContain('INTERNAL-NOTE');
      expect(text).not.toContain('lena@example.com');
    }
    expect(page.text).toContain(`href="/units/${w.unit.id}/apply"`);

    // The owner and the admin do get the history.
    const own = await w.lena.get(`/api/listings/${id}`);
    expect(own.body.listing.events).toHaveLength(5);
    expect((await w.ada.get(`/api/listings/${id}`)).body.listing.ownerEmail).toBe(
      'lena@example.com',
    );
  });

  it('computed costs: the monthly total and the most one person pays if the unit is full', async () => {
    const w = await cast();
    await prisma.unit.update({
      where: { id: w.unit.id },
      data: { beds: 3, utilitiesCents: 10000, parkingCents: 5001 },
    });
    const id = await listingAt('APPROVED', w);

    // $4,000.00 + $100.00 + $50.01 = $4,150.01; split 3 ways the largest share is $1,383.34.
    const res = await w.sam.get(`/api/listings/${id}`);
    expect(res.body.listing.costs).toEqual({
      monthlyTotalCents: 415001,
      people: 3,
      perPersonCents: 138334,
    });
    const page = await w.sam.get(`/listings/${id}`);
    expect(page.text).toContain('$4,150.01');
    expect(page.text).toContain('$1,383.34');
    expect((await w.sam.get('/listings')).text).toContain('$4,000.00');
  });

  it('hidden while the landlord is not ACTIVE; a leased unit leaves the list but keeps its page', async () => {
    const w = await cast();
    const id = await listingAt('APPROVED', w);
    const listed = async () => (await w.sam.get('/api/listings')).body.listings.map((l) => l.id);
    expect(await listed()).toEqual([id]);

    await prisma.user.update({ where: { id: w.lena.user.id }, data: { status: 'SUSPENDED' } });
    expect(await listed()).toEqual([]);
    expect((await w.sam.get(`/listings/${id}`)).status).toBe(404);
    await prisma.user.update({ where: { id: w.lena.user.id }, data: { status: 'ACTIVE' } });

    await prisma.unit.update({ where: { id: w.unit.id }, data: { status: 'LEASED' } });
    expect(await listed()).toEqual([]);
    const res = await w.sam.get(`/api/listings/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.listing.viewer.canApply).toBe(false);
    const page = await w.sam.get(`/listings/${id}`);
    expect(page.text).toContain('This unit has been leased');
    expect(page.text).not.toContain(`/units/${w.unit.id}/apply`);
  });

  it('text typed by a landlord or an admin is escaped on every page', async () => {
    const w = await cast();
    const id = await createListing(w.lena, w.unit.id, {
      title: '<script>alert(1)</script>',
      description: '<img src=x onerror=alert(2)>',
    });
    await move(w.lena, id, 'submit');
    const queue = (await w.ada.get('/admin/listings')).text;
    await decide(w.ada, id, 'request-changes', { comment: '<b>bold</b>' });
    const returned = (await w.lena.get(`/listings/${id}`)).text;
    await move(w.lena, id, 'submit');
    await decide(w.ada, id, 'approve');
    const pages = [
      queue,
      returned,
      (await w.lena.get('/listings')).text,
      (await w.sam.get('/listings')).text,
      (await w.sam.get(`/listings/${id}`)).text,
      (await w.ada.get('/admin/listings')).text,
    ];
    for (const text of pages) {
      expect(text).not.toContain('<script>alert(1)');
      expect(text).not.toContain('<img src=x');
      expect(text).not.toContain('<b>bold</b>');
    }
    expect(returned).toContain('&lt;b&gt;bold&lt;/b&gt;');
  });
});

describe('who can do what', () => {
  it('a student gets 403 on every landlord and admin route, and nothing changes', async () => {
    const w = await cast();
    const id = await listingAt('SUBMITTED', w);
    const { sam, unit } = w;
    const tries = [
      sam.get(`/units/${unit.id}/listings/new`),
      sam.post(`/units/${unit.id}/listings`, LISTING),
      sam.get(`/listings/${id}/edit`),
      sam.post(`/listings/${id}`, LISTING),
      move(sam, id, 'submit'),
      move(sam, id, 'archive'),
      sam.get('/admin/listings'),
      sam.get('/api/admin/listings'),
      decide(sam, id, 'approve'),
      decide(sam, id, 'reject'),
      decide(sam, id, 'request-changes', { comment: 'x' }),
    ];
    for (const res of await Promise.all(tries)) expect(res.status, res.req.path).toBe(403);
    expect(await statusOf(id)).toBe('SUBMITTED');
    expect(await prisma.listing.count()).toBe(1);
    expect(await eventsOf(id)).toHaveLength(2);
  });

  it("another landlord gets 404 everywhere, and cannot list someone else's unit", async () => {
    const w = await cast();
    const lia = await person('lia@example.com', 'LANDLORD');
    const draft = await createListing(w.lena, w.unit.id);
    const unit2 = await makeUnit(w.lena.user.id, { listed: false, label: '3C' });
    const approved = await listingAt('APPROVED', { ...w, unit: unit2 });
    const unit3 = await makeUnit(w.lena.user.id, { listed: false, label: '4D' });

    const tries = [
      lia.get(`/listings/${draft}`),
      lia.get(`/api/listings/${draft}`),
      lia.get(`/listings/${draft}/edit`),
      lia.post(`/listings/${draft}`, { ...LISTING, title: 'Hijacked' }),
      move(lia, draft, 'submit'),
      lia.get(`/listings/${approved}`),
      move(lia, approved, 'archive'),
      lia.get(`/units/${unit3.id}/listings/new`),
      lia.post(`/units/${unit3.id}/listings`, LISTING),
    ];
    for (const res of await Promise.all(tries)) expect(res.status, res.req.path).toBe(404);

    expect((await lia.get('/api/listings')).body.listings).toEqual([]);
    expect((await lia.get('/listings')).text).not.toContain(LISTING.title);
    expect(await statusOf(draft)).toBe('DRAFT');
    expect(await statusOf(approved)).toBe('APPROVED');
    expect((await prisma.listing.findUnique({ where: { id: draft } })).title).toBe(LISTING.title);
    expect(await prisma.listing.count()).toBe(2);
  });

  it('a landlord cannot review listings: 403 on the admin routes, even for their own', async () => {
    const w = await cast();
    const id = await listingAt('SUBMITTED', w);
    const tries = [
      w.lena.get('/admin/listings'),
      w.lena.get('/api/admin/listings'),
      decide(w.lena, id, 'approve'),
      decide(w.lena, id, 'reject'),
      decide(w.lena, id, 'request-changes', { comment: 'x' }),
    ];
    for (const res of await Promise.all(tries)) expect(res.status, res.req.path).toBe(403);
    expect(await statusOf(id)).toBe('SUBMITTED');
  });

  it('an admin can read every listing, but cannot create, edit, or submit one (403)', async () => {
    const w = await cast();
    const id = await createListing(w.lena, w.unit.id);
    const page = await w.ada.get(`/listings/${id}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('lena@example.com');

    const unit2 = await makeUnit(w.lena.user.id, { listed: false, label: '3C' });
    const tries = [
      w.ada.get(`/units/${unit2.id}/listings/new`),
      w.ada.post(`/units/${unit2.id}/listings`, LISTING),
      w.ada.get(`/listings/${id}/edit`),
      w.ada.post(`/listings/${id}`, { ...LISTING, title: 'Admin edit' }),
      move(w.ada, id, 'submit'),
    ];
    for (const res of await Promise.all(tries)) expect(res.status, res.req.path).toBe(403);
    expect(await statusOf(id)).toBe('DRAFT');
    expect(await prisma.listing.count()).toBe(1);
  });

  it('logged-out visitors go to login (pages) or get 401 (API); a POST without a CSRF token is refused', async () => {
    const w = await cast();
    const id = await createListing(w.lena, w.unit.id);
    for (const path of ['/listings', `/listings/${id}`, '/admin/listings']) {
      const res = await newAgent().get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.location, path).toBe('/login');
    }
    expect((await newAgent().get('/api/listings')).status).toBe(401);

    const noToken = await w.lena.agent
      .post(`/listings/${id}/submit`)
      .set('Accept', 'application/json');
    expect(noToken.status).toBe(403);
    expect(await statusOf(id)).toBe('DRAFT');
  });
});

// --- listings and applications -----------------------------------------------------

describe('applications need an approved listing', () => {
  it('a group can apply only while the unit has an APPROVED listing', async () => {
    const { lena, ada, unit } = await cast();
    const amy = await person('amy@scu.edu', 'STUDENT');
    const group = await makeGroup('Hilltop', [amy.user]);
    const applyPage = () => amy.get(`/units/${unit.id}/apply`);

    // No listing, then a draft, then one waiting for review: the unit doesn't exist for students.
    expect((await applyPage()).status).toBe(404);
    expect((await applyAs(amy, unit.id, group.id)).status).toBe(404);
    const id = await createListing(lena, unit.id);
    expect((await applyAs(amy, unit.id, group.id)).status).toBe(404);
    await move(lena, id, 'submit');
    expect((await applyPage()).status).toBe(404);
    expect((await applyAs(amy, unit.id, group.id)).status).toBe(404);
    expect(await prisma.application.count()).toBe(0);

    // Approved: the apply page links back to the listing, and applying works.
    await decide(ada, id, 'approve');
    const page = await applyPage();
    expect(page.status).toBe(200);
    expect(page.text).toContain(`href="/listings/${id}"`);
    expect((await applyAs(amy, unit.id, group.id)).status).toBe(201);
  });

  it("archiving closes the unit's open applications, with a reason, and tells each group", async () => {
    const w = await cast();
    const [amy, ben, cal] = await Promise.all([
      person('amy@scu.edu', 'STUDENT'),
      person('ben@scu.edu', 'STUDENT'),
      person('cal@scu.edu', 'STUDENT'),
    ]);
    const id = await listingAt('APPROVED', w);
    const hilltop = await makeGroup('Hilltop', [amy.user, ben.user]);
    const solo = await makeGroup('Solo', [cal.user]);
    const dana = await person('dana@scu.edu', 'STUDENT');
    const gone = await makeGroup('Gone', [dana.user]);

    const offered = (await applyAs(amy, w.unit.id, hilltop.id)).body.application.id;
    const waiting = (await applyAs(cal, w.unit.id, solo.id)).body.application.id;
    const withdrawn = (await applyAs(dana, w.unit.id, gone.id)).body.application.id;
    expect((await act(dana, withdrawn, 'withdraw')).status).toBe(200);
    expect((await act(w.lena, offered, 'start-review')).status).toBe(200);
    expect((await act(w.lena, offered, 'offer', { offerDays: 3 })).status).toBe(200);

    // The landlord's page says what archiving will do.
    expect((await w.lena.get(`/listings/${id}`)).text).toContain('2 open applications');

    const notices = await noticesFrom(async () => {
      expect((await move(w.lena, id, 'archive')).status).toBe(200);
    });

    const status = async (appId) =>
      (await prisma.application.findUnique({ where: { id: appId } })).status;
    expect(await status(offered)).toBe('CLOSED');
    expect(await status(waiting)).toBe('CLOSED');
    expect(await status(withdrawn)).toBe('WITHDRAWN'); // finished ones are left alone
    expect((await applicationEvents(offered)).at(-1)).toMatchObject({
      actorId: null,
      actorType: 'SYSTEM',
      fromStatus: 'OFFERED',
      toStatus: 'CLOSED',
      comment: 'The listing was taken down',
    });
    expect((await applicationEvents(waiting)).at(-1)).toMatchObject({
      fromStatus: 'SUBMITTED',
      toStatus: 'CLOSED',
    });
    expect(who(notices)).toEqual([
      'amy@scu.edu APPLICATION_CLOSED',
      'ben@scu.edu APPLICATION_CLOSED',
      'cal@scu.edu APPLICATION_CLOSED',
    ]);
    expect(notices[0].message).toBe(
      'Your group’s application for unit 2B at Franklin House was closed: the listing was taken down.',
    );
    expect(notices[0].link).toBe(`/applications/${offered}`);

    // The closed offer can't be accepted, and the unit is still available.
    const accept = await ben.post(`/api/applications/${offered}/accept`);
    expect(accept.status).toBe(409);
    expect((await prisma.unit.findUnique({ where: { id: w.unit.id } })).status).toBe('AVAILABLE');
  });

  it('race ×5: accepting an offer vs. archiving the listing never leaves an open offer on an archived listing', async () => {
    const w = await cast();
    const amy = await person('amy@scu.edu', 'STUDENT');
    for (let round = 1; round <= 5; round += 1) {
      const unit = await makeUnit(w.lena.user.id, { listed: false });
      const id = await listingAt('APPROVED', { ...w, unit });
      const group = await makeGroup(`Group ${round}`, [amy.user], [], `FALL-20${30 + round}`);
      const appId = (await applyAs(amy, unit.id, group.id)).body.application.id;
      await act(w.lena, appId, 'start-review');
      await act(w.lena, appId, 'offer', { offerDays: 3 });

      const [accept, archive] = await Promise.all([
        amy.post(`/api/applications/${appId}/accept`),
        move(w.lena, id, 'archive'),
      ]);
      const label = `round ${round}: accept ${accept.status}, archive ${archive.status}`;
      const app = await prisma.application.findUnique({ where: { id: appId } });
      const leased = (await prisma.unit.findUnique({ where: { id: unit.id } })).status;
      expect(archive.status, label).toBe(200);
      if (accept.status === 200) {
        expect([app.status, leased], label).toEqual(['ACCEPTED', 'LEASED']);
      } else {
        expect(accept.status, label).toBe(409);
        expect([app.status, leased], label).toEqual(['CLOSED', 'AVAILABLE']);
      }
    }
  });

  it('an offer on a listing that is no longer approved cannot be accepted (409 LISTING_NOT_APPROVED)', async () => {
    const w = await cast();
    const amy = await person('amy@scu.edu', 'STUDENT');
    const id = await listingAt('APPROVED', w);
    const group = await makeGroup('Hilltop', [amy.user]);
    const appId = (await applyAs(amy, w.unit.id, group.id)).body.application.id;
    await act(w.lena, appId, 'start-review');
    await act(w.lena, appId, 'offer', { offerDays: 3 });

    // Changed straight in the database, so the application was NOT closed with it.
    await prisma.listing.update({ where: { id }, data: { status: 'ARCHIVED' } });
    const res = await amy.post(`/api/applications/${appId}/accept`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LISTING_NOT_APPROVED');
    expect((await prisma.unit.findUnique({ where: { id: w.unit.id } })).status).toBe('AVAILABLE');
    expect((await prisma.application.findUnique({ where: { id: appId } })).status).toBe('OFFERED');
  });
});

// --- notifications -----------------------------------------------------------------

describe('notifications', () => {
  it('submitting tells every admin; each decision tells the landlord; nobody hears about their own action', async () => {
    const w = await cast();
    await person('bea@scu.edu', 'ADMIN');
    const id = await createListing(w.lena, w.unit.id);
    const title = `“${LISTING.title}”`;

    const submitted = await noticesFrom(() => move(w.lena, id, 'submit'));
    expect(who(submitted)).toEqual([
      'ada@scu.edu LISTING_SUBMITTED',
      'bea@scu.edu LISTING_SUBMITTED',
    ]);
    expect(submitted[0]).toMatchObject({
      link: '/admin/listings',
      message: `lena@example.com submitted the listing ${title} (unit 2B at Franklin House) for review.`,
    });

    const returned = await noticesFrom(() =>
      decide(w.ada, id, 'request-changes', { comment: 'Say whether pets are allowed.' }),
    );
    expect(who(returned)).toEqual(['lena@example.com LISTING_CHANGES_REQUESTED']);
    expect(returned[0]).toMatchObject({
      link: `/listings/${id}`,
      message: `A Stable admin asked for changes to your listing ${title}. Comment: “Say whether pets are allowed.”`,
    });

    await move(w.lena, id, 'submit');
    const approved = await noticesFrom(() => decide(w.ada, id, 'approve'));
    expect(who(approved)).toEqual(['lena@example.com LISTING_APPROVED']);
    expect(approved[0].message).toBe(
      `Your listing ${title} was approved. Students can see it now.`,
    );

    // The landlord archiving their own listing notifies nobody.
    expect(await noticesFrom(() => move(w.lena, id, 'archive'))).toEqual([]);

    // Rejected, and archived by an admin.
    const second = await listingAt('SUBMITTED', w);
    const rejected = await noticesFrom(() => decide(w.ada, second, 'reject', { comment: 'No.' }));
    expect(who(rejected)).toEqual(['lena@example.com LISTING_REJECTED']);
    expect(rejected[0].message).toBe(`Your listing ${title} was rejected. Comment: “No.”`);

    const third = await listingAt('APPROVED', w);
    const archived = await noticesFrom(() => move(w.ada, third, 'archive'));
    expect(who(archived)).toEqual(['lena@example.com LISTING_ARCHIVED']);
    expect(archived[0]).toMatchObject({
      link: `/listings/${third}`,
      message: `A Stable admin archived your listing ${title}. Students can no longer see it.`,
    });
  });

  it('a refused move leaves no notification behind', async () => {
    const w = await cast();
    const id = await createListing(w.lena, w.unit.id);
    const notices = await noticesFrom(async () => {
      expect((await decide(w.ada, id, 'approve')).status).toBe(409); // still a draft
      expect((await move(w.lena, id, 'archive')).status).toBe(409);
    });
    expect(notices).toEqual([]);
  });
});

// --- pages -------------------------------------------------------------------------

describe('pages', () => {
  it('each dashboard links to its listings page', async () => {
    const w = await cast();
    expect((await w.lena.get('/dashboard/landlord')).text).toContain('href="/listings"');
    expect((await w.sam.get('/dashboard/student')).text).toContain('href="/listings"');
    const admin = await w.ada.get('/dashboard/admin');
    expect(admin.text).toContain('href="/admin/listings"');
    expect(admin.text).toContain('No listings waiting for review');
  });

  it("the property page shows each unit's listing, or a link to create one", async () => {
    const w = await cast();
    const propertyPage = async () => (await w.lena.get(`/properties/${w.unit.propertyId}`)).text;
    expect(await propertyPage()).toContain(`href="/units/${w.unit.id}/listings/new"`);

    const id = await createListing(w.lena, w.unit.id);
    const page = await propertyPage();
    expect(page).toContain(`href="/listings/${id}"`);
    expect(page).toContain('Draft');
    expect(page).not.toContain(`href="/units/${w.unit.id}/listings/new"`);
  });

  it('an approved listing whose unit is leased says "Leased" to the landlord and admins', async () => {
    const w = await cast();
    const id = await listingAt('APPROVED', w);
    const LEASED_BADGE = '<span class="badge leased">Leased</span>';
    const pages = async () => [
      (await w.lena.get('/listings')).text,
      (await w.ada.get('/listings')).text,
      (await w.lena.get(`/listings/${id}`)).text,
      (await w.ada.get(`/listings/${id}`)).text,
    ];
    for (const page of await pages()) expect(page).not.toContain(LEASED_BADGE);

    // What accept does to the unit (the listing itself stays APPROVED).
    await prisma.unit.update({ where: { id: w.unit.id }, data: { status: 'LEASED' } });
    for (const page of await pages()) {
      expect(page).toContain('Approved</span>');
      expect(page).toContain(LEASED_BADGE);
    }
    expect(await statusOf(id)).toBe('APPROVED');
  });

  it('"My listings" also lists units that have no listing yet', async () => {
    const w = await cast();
    const page = await w.lena.get('/listings');
    expect(page.status).toBe(200);
    expect(page.text).toContain("You haven't created a listing yet.");
    expect(page.text).toContain(`href="/units/${w.unit.id}/listings/new"`);

    await createListing(w.lena, w.unit.id);
    expect((await w.lena.get('/listings')).text).not.toContain(
      `href="/units/${w.unit.id}/listings/new"`,
    );
  });

  it('the student list says so when nothing is listed', async () => {
    const { sam } = await cast();
    const page = await sam.get('/listings');
    expect(page.status).toBe(200);
    expect(page.text).toContain('No listings yet');
  });
});

// --- small pieces ----------------------------------------------------------------

describe('formatDateOnly()', () => {
  it('shows a calendar date as written, whatever the time zone', () => {
    expect(formatDateOnly('2027-09-01')).toBe('Sep 1, 2027');
    expect(formatDateOnly(new Date('2027-09-01T00:00:00.000Z'))).toBe('Sep 1, 2027');
    expect(formatDateOnly('2028-02-29')).toBe('Feb 29, 2028');
    expect(formatDateOnly(null)).toBe('');
  });
});

describe('database guards (rows written straight into the database)', () => {
  const row = (unitId, extra = {}) => ({
    unitId,
    title: 'T',
    description: 'D',
    availableFrom: new Date('2027-09-01'),
    leaseMonths: 12,
    ...extra,
  });

  it('refuses a second live listing for a unit, a bad lease length, and a blank title', async () => {
    const { unit } = await cast();
    await prisma.listing.create({ data: row(unit.id) });
    await expect(prisma.listing.create({ data: row(unit.id) })).rejects.toThrow();
    await expect(
      prisma.listing.create({ data: row(unit.id, { status: 'ARCHIVED', leaseMonths: 25 }) }),
    ).rejects.toThrow();
    await expect(
      prisma.listing.create({ data: row(unit.id, { status: 'ARCHIVED', title: '  ' }) }),
    ).rejects.toThrow();
    // A finished listing doesn't count as live.
    await prisma.listing.create({ data: row(unit.id, { status: 'REJECTED' }) });
    expect(await prisma.listing.count()).toBe(2);
  });

  it('refuses "changes requested" without a comment, and "submitted" without a time', async () => {
    const { lena, unit } = await cast();
    const listing = await prisma.listing.create({ data: row(unit.id) });
    const event = { listingId: listing.id, actorId: lena.user.id, actorType: 'ADMIN' };
    await expect(
      prisma.listingEvent.create({
        data: { ...event, fromStatus: 'SUBMITTED', toStatus: 'CHANGES_REQUESTED', comment: ' ' },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.listing.update({ where: { id: listing.id }, data: { status: 'SUBMITTED' } }),
    ).rejects.toThrow();
  });
});
