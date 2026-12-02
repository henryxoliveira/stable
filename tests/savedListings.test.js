/**
 * Saved listings (roadmap A6 part 2): a student keeps a short list of listings to
 * come back to. Saving never widens what they can see: a saved listing that stops
 * being visible simply drops out of the list.
 */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from './helpers/db.js';
import { app, postForm } from './helpers/http.js';
import { MISSING_ID, makeListing, makeUnit, person } from './helpers/applications.js';

beforeEach(resetDb);

// --- helpers -----------------------------------------------------------------

const TOKEN_PAGE = {
  LANDLORD: '/dashboard/landlord',
  ADMIN: '/dashboard/admin',
  STUDENT: '/applications',
};

/** Lena (landlord) with two approved listings ("First", "Second"); Sam and Sue (students); Ada (admin). */
async function cast() {
  const [lena, sam, sue, ada] = await Promise.all([
    person('lena@example.com', 'LANDLORD'),
    person('sam@scu.edu', 'STUDENT'),
    person('sue@scu.edu', 'STUDENT'),
    person('ada@scu.edu', 'ADMIN'),
  ]);
  const listed = async (title, status = 'APPROVED') => {
    const unit = await makeUnit(lena.user.id, { listed: false });
    return { unit, id: (await makeListing(unit.id, { status, title })).id };
  };
  const first = await listed('First');
  const second = await listed('Second');
  return { lena, sam, sue, ada, first, second, listed };
}

const form = (p, path, fields = {}) =>
  postForm(p.agent, path, fields, { tokenFrom: TOKEN_PAGE[p.user.role] });
const savedTitles = async (p) => (await p.get('/api/saved')).body.listings.map((l) => l.title);
const rows = (userId) => prisma.savedListing.findMany({ where: { userId } });

// --- tests -------------------------------------------------------------------

describe('saving and removing', () => {
  it('save a listing, find it under Saved, then remove it', async () => {
    const { sam, first } = await cast();
    expect(await savedTitles(sam)).toEqual([]);
    expect((await sam.get('/saved')).text).toContain("You haven't saved any listings yet");

    const saved = await form(sam, `/listings/${first.id}/save`);
    expect(saved.status).toBe(302);
    expect(saved.headers.location).toBe(`/listings/${first.id}`);
    expect(await savedTitles(sam)).toEqual(['First']);

    const page = (await sam.get('/saved')).text;
    expect(page).toContain(`href="/listings/${first.id}"`);
    expect(page).toContain(`action="/listings/${first.id}/unsave"`);
    // The listing page now offers "remove" instead of "save"; the list of listings marks it.
    const listing = (await sam.get(`/listings/${first.id}`)).text;
    expect(listing).toContain(`action="/listings/${first.id}/unsave"`);
    expect(listing).not.toContain(`action="/listings/${first.id}/save"`);
    expect((await sam.get('/listings')).text.match(/class="badge saved"/g)).toHaveLength(1);

    const removed = await form(sam, `/listings/${first.id}/unsave`, { from: 'saved' });
    expect(removed.status).toBe(302);
    expect(removed.headers.location).toBe('/saved');
    expect(await savedTitles(sam)).toEqual([]);
    expect((await sam.get(`/listings/${first.id}`)).text).toContain(
      `action="/listings/${first.id}/save"`,
    );
  });

  it('the newest save comes first; JSON clients get JSON back', async () => {
    const { sam, first, second } = await cast();
    expect((await sam.post(`/listings/${first.id}/save`)).body).toEqual({ saved: true });
    expect((await sam.post(`/listings/${second.id}/save`)).status).toBe(200);
    expect(await savedTitles(sam)).toEqual(['Second', 'First']);
    expect((await sam.post(`/listings/${second.id}/unsave`)).body).toEqual({ saved: false });
    expect(await savedTitles(sam)).toEqual(['First']);
  });

  it('saving twice (even at the same moment) keeps one row; removing twice is fine', async () => {
    const { sam, first } = await cast();
    const results = await Promise.all([
      sam.post(`/listings/${first.id}/save`),
      sam.post(`/listings/${first.id}/save`),
      sam.post(`/listings/${first.id}/save`),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await rows(sam.user.id)).toHaveLength(1);

    expect((await sam.post(`/listings/${first.id}/unsave`)).status).toBe(200);
    expect((await sam.post(`/listings/${first.id}/unsave`)).status).toBe(200);
    expect(await rows(sam.user.id)).toHaveLength(0);
  });
});

describe('saving never shows more than a student may see', () => {
  it('saving a draft, a missing listing, or a malformed id is refused, and nothing is saved', async () => {
    const { sam, listed } = await cast();
    const draft = await listed('Draft', 'DRAFT');
    expect((await sam.post(`/listings/${draft.id}/save`)).status).toBe(404);
    expect((await sam.post(`/listings/${MISSING_ID}/save`)).status).toBe(404);
    expect((await sam.post('/listings/not-an-id/save')).status).toBe(400);
    expect(await rows(sam.user.id)).toEqual([]);
  });

  it('a saved listing that gets archived disappears from Saved, and saving it again 404s', async () => {
    const { sam, first, second } = await cast();
    await sam.post(`/listings/${first.id}/save`);
    await sam.post(`/listings/${second.id}/save`);
    await prisma.listing.update({ where: { id: first.id }, data: { status: 'ARCHIVED' } });

    expect(await savedTitles(sam)).toEqual(['Second']);
    expect((await sam.get('/saved')).text).not.toContain('First');
    expect((await sam.post(`/listings/${first.id}/save`)).status).toBe(404);
    // Removing it still works (their own row), and tells them nothing about the listing.
    expect((await sam.post(`/listings/${first.id}/unsave`)).status).toBe(200);
    expect(await rows(sam.user.id)).toHaveLength(1);
  });

  it("hidden while its landlord is suspended, and back when they aren't", async () => {
    const { lena, sam, first } = await cast();
    await sam.post(`/listings/${first.id}/save`);
    await prisma.user.update({ where: { id: lena.user.id }, data: { status: 'SUSPENDED' } });
    expect(await savedTitles(sam)).toEqual([]);
    await prisma.user.update({ where: { id: lena.user.id }, data: { status: 'ACTIVE' } });
    expect(await savedTitles(sam)).toEqual(['First']);
  });

  it('a saved listing whose unit was leased stays in the list, marked as leased', async () => {
    const { sam, first } = await cast();
    await sam.post(`/listings/${first.id}/save`);
    await prisma.unit.update({ where: { id: first.unit.id }, data: { status: 'LEASED' } });
    expect(await savedTitles(sam)).toEqual(['First']);
    expect((await sam.get('/saved')).text).toContain('This unit has been leased');
  });

  it("one student's saved listings are invisible to another", async () => {
    const { sam, sue, first } = await cast();
    await sam.post(`/listings/${first.id}/save`);
    expect(await savedTitles(sue)).toEqual([]);
    expect((await sue.get('/saved')).text).not.toContain('First');
    expect((await sue.get(`/listings/${first.id}`)).text).toContain(
      `action="/listings/${first.id}/save"`,
    );
    // Sue removing "her" save of it doesn't touch Sam's.
    await sue.post(`/listings/${first.id}/unsave`);
    expect(await savedTitles(sam)).toEqual(['First']);
  });
});

describe('saved listings that are no longer available (review fix)', () => {
  it('the Saved page says how many are gone, and can clear them', async () => {
    const { sam, first, second } = await cast();
    await sam.post(`/listings/${first.id}/save`);
    await sam.post(`/listings/${second.id}/save`);
    expect((await sam.get('/saved')).text).not.toContain('no longer available');

    await prisma.listing.update({ where: { id: first.id }, data: { status: 'ARCHIVED' } });
    const api = (await sam.get('/api/saved')).body;
    expect(api.listings.map((l) => l.title)).toEqual(['Second']);
    expect(api.unavailableCount).toBe(1);
    const page = (await sam.get('/saved')).text;
    expect(page).toContain('1 saved listing is no longer available');
    expect(page).toContain('action="/saved/remove-unavailable"');
    // The page never says which listing it was (the student may not see it any more).
    expect(page).not.toContain('First');

    const cleared = await form(sam, '/saved/remove-unavailable');
    expect(cleared.status).toBe(302);
    expect(cleared.headers.location).toBe('/saved');
    expect((await rows(sam.user.id)).map((r) => r.listingId)).toEqual([second.id]);
    expect((await sam.get('/api/saved')).body.unavailableCount).toBe(0);
  });

  it("clearing touches only the student's own unavailable rows", async () => {
    const { sam, sue, first, second } = await cast();
    for (const p of [sam, sue]) {
      await p.post(`/listings/${first.id}/save`);
      await p.post(`/listings/${second.id}/save`);
    }
    await prisma.listing.update({ where: { id: first.id }, data: { status: 'ARCHIVED' } });
    expect((await sam.post('/saved/remove-unavailable')).body).toEqual({ removed: 1 });
    expect(await rows(sam.user.id)).toHaveLength(1);
    expect(await rows(sue.user.id)).toHaveLength(2); // Sue's are hers to clear
  });

  it('a landlord or an admin cannot use it (403)', async () => {
    const { lena, ada } = await cast();
    expect((await lena.post('/saved/remove-unavailable')).status).toBe(403);
    expect((await ada.post('/saved/remove-unavailable')).status).toBe(403);
  });
});

describe('who can use saved listings', () => {
  it('a landlord and an admin get 403 on every saved-listing route, and no save button', async () => {
    const { lena, ada, first } = await cast();
    for (const p of [lena, ada]) {
      expect((await p.post(`/listings/${first.id}/save`)).status, p.user.role).toBe(403);
      expect((await p.post(`/listings/${first.id}/unsave`)).status).toBe(403);
      expect((await p.get('/saved')).status).toBe(403);
      expect((await p.get('/api/saved')).status).toBe(403);
      expect((await p.get(`/listings/${first.id}`)).text).not.toContain('/save"');
    }
    expect(await prisma.savedListing.count()).toBe(0);
  });

  it('a logged-out visitor goes to login (401 for JSON); a save without a CSRF token is refused', async () => {
    const { sam, first } = await cast();
    const anon = await request(app).get('/saved');
    expect(anon.status).toBe(302);
    expect(anon.headers.location).toBe('/login');
    expect((await request(app).get('/api/saved')).status).toBe(401);

    const noToken = await sam.agent.post(`/listings/${first.id}/save`).type('form').send({});
    expect(noToken.status).toBe(403);
    expect(await rows(sam.user.id)).toEqual([]);
  });

  it('the student dashboard links to Saved', async () => {
    const { sam } = await cast();
    expect((await sam.get('/dashboard/student')).text).toContain('href="/saved"');
  });
});
