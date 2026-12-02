/**
 * Floor plan images (roadmap A4 part 2): one image per floor plan, kept in the same
 * file store as listing photos and only ever sent by the app after an access check.
 */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { UPLOADS_PER_HOUR } from '../src/middleware/rateLimit.js';
import { createMemoryStorage } from '../src/services/storage.service.js';
import { prisma, resetDb } from './helpers/db.js';
import { app, getCsrfToken, login, postForm } from './helpers/http.js';
import { MISSING_ID, makeListing, makeUnit, person } from './helpers/applications.js';
import { HTML_NAMED_JPG, JPEG, PNG, SVG } from './helpers/images.js';

const storage = app.locals.storage;

beforeEach(async () => {
  await resetDb();
  storage.clear();
});

// --- helpers -----------------------------------------------------------------

const TOKEN_PAGE = {
  LANDLORD: '/dashboard/landlord',
  ADMIN: '/dashboard/admin',
  STUDENT: '/applications',
};

/** Lena (landlord) with a unit that has one floor plan and no listing yet; Lars, Ada, Sam. */
async function cast() {
  const [lena, lars, ada, sam] = await Promise.all([
    person('lena@example.com', 'LANDLORD'),
    person('lars@example.com', 'LANDLORD'),
    person('ada@scu.edu', 'ADMIN'),
    person('sam@scu.edu', 'STUDENT'),
  ]);
  const unit = await makeUnit(lena.user.id, { listed: false });
  const plan = await prisma.floorPlan.create({ data: { unitId: unit.id, name: 'Main floor' } });
  return { lena, lars, ada, sam, unit, id: plan.id, url: `/floor-plans/${plan.id}/image` };
}

/** Upload the way /js/upload-form.js does: multipart, CSRF token in the header, JSON back. */
async function upload(p, planId, buffer = PNG, filename = 'plan.png') {
  const token = await getCsrfToken(p.agent, TOKEN_PAGE[p.user.role]);
  return p.agent
    .post(`/floor-plans/${planId}/image`)
    .set('x-csrf-token', token)
    .set('Accept', 'application/json')
    .attach('image', buffer, filename);
}

const form = (p, path) => postForm(p.agent, path, {}, { tokenFrom: TOKEN_PAGE[p.user.role] });
const planRow = (id) => prisma.floorPlan.findUnique({ where: { id } });

// --- tests -------------------------------------------------------------------

describe('setting the image', () => {
  it('the owner sets, replaces, and removes an image; the old file never lingers', async () => {
    const { lena, id, url } = await cast();
    expect((await lena.get(url)).status).toBe(404); // no image yet

    const first = await upload(lena, id);
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ imageUrl: url, location: `/floor-plans/${id}/edit` });
    const afterFirst = await planRow(id);
    expect(afterFirst.imageType).toBe('image/png');
    expect(afterFirst.imageKey).toMatch(new RegExp(`^floor-plans/${id}/[0-9a-f-]{36}$`));
    expect((await storage.read(afterFirst.imageKey)).equals(PNG)).toBe(true);

    // Replace it: a new key, the new bytes, and the old file is gone.
    expect((await upload(lena, id, JPEG, 'plan.jpg')).status).toBe(201);
    const afterSecond = await planRow(id);
    expect(afterSecond.imageType).toBe('image/jpeg');
    expect(afterSecond.imageKey).not.toBe(afterFirst.imageKey);
    expect(storage.size).toBe(1);
    const shown = await lena.get(url);
    expect(shown.status).toBe(200);
    expect(shown.headers['content-type']).toBe('image/jpeg');
    expect(shown.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(shown.body).equals(JPEG)).toBe(true);

    // Remove it.
    const removed = await form(lena, `/floor-plans/${id}/image/delete`);
    expect(removed.status).toBe(302);
    expect(removed.headers.location).toBe(`/floor-plans/${id}/edit`);
    expect(await planRow(id)).toMatchObject({ imageKey: null, imageType: null });
    expect(storage.size).toBe(0);
    expect((await lena.get(url)).status).toBe(404);
    // Removing again (a stale page) is a 404.
    expect((await form(lena, `/floor-plans/${id}/image/delete`)).status).toBe(404);
  });

  it('refuses a non-image named .jpg, an SVG, and a request with no file: nothing changes', async () => {
    const { lena, id } = await cast();
    for (const [bytes, name] of [
      [HTML_NAMED_JPG, 'plan.jpg'],
      [SVG, 'plan.svg'],
    ]) {
      const res = await upload(lena, id, bytes, name);
      expect(res.status, name).toBe(400);
      expect(res.body.error.message).toBe("That file isn't a JPEG, PNG, or WebP image.");
    }
    const token = await getCsrfToken(lena.agent, TOKEN_PAGE.LANDLORD);
    const none = await lena.agent
      .post(`/floor-plans/${id}/image`)
      .set('x-csrf-token', token)
      .set('Accept', 'application/json')
      .field('note', 'no file');
    expect(none.status).toBe(400);
    expect(none.body.error.message).toBe('Choose an image to upload.');
    expect(await planRow(id)).toMatchObject({ imageKey: null, imageType: null });
    expect(storage.size).toBe(0);
  });

  it('a refused replacement keeps the image that was there', async () => {
    const { lena, id, url } = await cast();
    await upload(lena, id);
    expect((await upload(lena, id, HTML_NAMED_JPG, 'plan.jpg')).status).toBe(400);
    expect(storage.size).toBe(1);
    expect(Buffer.from((await lena.get(url)).body).equals(PNG)).toBe(true);
  });
});

describe('who can see the image', () => {
  it("a student sees it only once the unit's listing is approved (and its landlord is active)", async () => {
    const { lena, sam, unit, id, url } = await cast();
    await upload(lena, id);
    expect((await sam.get(url)).status).toBe(404); // no listing at all

    const listing = await makeListing(unit.id, { status: 'DRAFT' });
    expect((await sam.get(url)).status).toBe(404);

    await prisma.listing.update({
      where: { id: listing.id },
      data: { status: 'APPROVED', submittedAt: new Date() },
    });
    const res = await sam.get(url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    // The listing page shows it to the student.
    expect((await sam.get(`/listings/${listing.id}`)).text).toContain(`src="${url}"`);
    expect((await sam.get(`/api/listings/${listing.id}`)).body.listing.unit.floorPlans).toEqual([
      { name: 'Main floor', squareFeet: null, notes: null, imageUrl: url },
    ]);

    await prisma.user.update({ where: { id: lena.user.id }, data: { status: 'SUSPENDED' } });
    expect((await sam.get(url)).status).toBe(404);
    await prisma.user.update({ where: { id: lena.user.id }, data: { status: 'ACTIVE' } });
    await prisma.listing.update({ where: { id: listing.id }, data: { status: 'ARCHIVED' } });
    expect((await sam.get(url)).status).toBe(404);
  });

  it('the owner and an admin always see it; a floor plan with no image has no imageUrl', async () => {
    const { lena, ada, unit, id, url } = await cast();
    const listing = await makeListing(unit.id, { status: 'DRAFT' });
    const plans = async () =>
      (await lena.get(`/api/listings/${listing.id}`)).body.listing.unit.floorPlans;
    expect((await plans())[0].imageUrl).toBeNull();

    await upload(lena, id);
    expect((await plans())[0].imageUrl).toBe(url);
    expect((await lena.get(url)).status).toBe(200);
    expect((await ada.get(url)).status).toBe(200);
    // The property page links to it for both.
    for (const p of [lena, ada]) {
      expect((await p.get(`/properties/${unit.propertyId}`)).text).toContain(`href="${url}"`);
    }
  });

  it('a missing id is a 404, a malformed id is a 400, and a lost file is a 404', async () => {
    const { lena, id, url } = await cast();
    expect((await lena.get(`/floor-plans/${MISSING_ID}/image`)).status).toBe(404);
    expect((await lena.get('/floor-plans/not-an-id/image')).status).toBe(400);
    await upload(lena, id);
    storage.clear();
    expect((await lena.get(url)).status).toBe(404);
  });
});

describe('who can change the image', () => {
  it('another landlord gets 404 on set, remove, and read; nothing changes', async () => {
    const { lena, lars, id, url } = await cast();
    await upload(lena, id);
    expect((await upload(lars, id, JPEG)).status).toBe(404);
    expect((await form(lars, `/floor-plans/${id}/image/delete`)).status).toBe(404);
    expect((await lars.get(url)).status).toBe(404);
    expect((await planRow(id)).imageType).toBe('image/png');
    expect(storage.size).toBe(1);
  });

  it('a student or an admin cannot set or remove it (403)', async () => {
    const { lena, ada, sam, id } = await cast();
    await upload(lena, id);
    for (const p of [sam, ada]) {
      expect((await upload(p, id, JPEG)).status, p.user.role).toBe(403);
      expect((await form(p, `/floor-plans/${id}/image/delete`)).status).toBe(403);
    }
    expect((await planRow(id)).imageType).toBe('image/png');
  });

  it('logged-out visitors go to login; an upload without a CSRF token is refused', async () => {
    const { lena, id, url } = await cast();
    await upload(lena, id);
    const anon = await request.agent(app).get(url);
    expect(anon.status).toBe(302);
    expect(anon.headers.location).toBe('/login');

    const noToken = await lena.agent
      .post(`/floor-plans/${id}/image`)
      .set('Accept', 'application/json')
      .attach('image', JPEG, 'plan.jpg');
    expect(noToken.status).toBe(403);
    expect((await planRow(id)).imageType).toBe('image/png');
  });
});

describe('the edit page', () => {
  it('shows the upload form; with an image, also the image and a remove button', async () => {
    const { lena, id, url } = await cast();
    const before = (await lena.get(`/floor-plans/${id}/edit`)).text;
    expect(before).toContain(`action="/floor-plans/${id}/image"`);
    expect(before).toContain('/js/upload-form.js');
    expect(before).not.toContain(`src="${url}"`);

    await upload(lena, id);
    const after = (await lena.get(`/floor-plans/${id}/edit`)).text;
    expect(after).toContain(`src="${url}"`);
    expect(after).toContain(`action="/floor-plans/${id}/image/delete"`);
  });
});

describe('caching and the upload limit (review fixes)', () => {
  it('the image is sent with no-cache, so a replaced or removed image never shows from the browser cache', async () => {
    const { lena, id, url } = await cast();
    await upload(lena, id);
    const res = await lena.get(url);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-cache');
  });

  it(`floor plan uploads share the ${UPLOADS_PER_HOUR}-per-hour limit with photos`, async () => {
    const { id } = await cast();
    const own = createApp({ storage: createMemoryStorage() });
    const agent = request.agent(own);
    await login(agent, 'lena@example.com');
    const token = await getCsrfToken(agent, '/dashboard/landlord');
    const send = (bytes) =>
      agent
        .post(`/floor-plans/${id}/image`)
        .set('x-csrf-token', token)
        .set('Accept', 'application/json')
        .attach('image', bytes, 'plan.jpg');
    for (let i = 1; i <= UPLOADS_PER_HOUR; i += 1) {
      expect((await send(HTML_NAMED_JPG)).status, `upload ${i}`).toBe(400);
    }
    expect((await send(PNG)).status).toBe(429);
    expect((await planRow(id)).imageKey).toBeNull();
  });
});

describe('uploads turned off (no storage configured)', () => {
  it('setting an image is a 503, and the edit page says images are unavailable', async () => {
    const { id } = await cast();
    const agent = request.agent(createApp({ storage: null }));
    await login(agent, 'lena@example.com');
    const token = await getCsrfToken(agent, '/dashboard/landlord');
    const res = await agent
      .post(`/floor-plans/${id}/image`)
      .set('x-csrf-token', token)
      .set('Accept', 'application/json')
      .attach('image', PNG, 'plan.png');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPLOADS_DISABLED');
    const page = (await agent.get(`/floor-plans/${id}/edit`)).text;
    expect(page).toContain('Image uploads are turned off');
    expect(page).not.toContain(`action="/floor-plans/${id}/image"`);
  });
});

describe('database guards', () => {
  it('refuses an image key without a type, a type without a key, and an unknown type', async () => {
    const { id } = await cast();
    const set = (data) => prisma.floorPlan.update({ where: { id }, data });
    await expect(set({ imageKey: 'floor-plans/x/y' })).rejects.toThrow();
    await expect(set({ imageType: 'image/png' })).rejects.toThrow();
    await expect(
      set({ imageKey: 'floor-plans/x/y', imageType: 'image/svg+xml' }),
    ).rejects.toThrow();
    await expect(
      set({ imageKey: 'floor-plans/x/y', imageType: 'image/png' }),
    ).resolves.toBeTruthy();
  });
});
