/**
 * Listing photos (roadmap A4 part 1): upload, show, delete, and who may do each.
 * Files go to the app's storage (an in-memory store in tests, Google Cloud Storage
 * in production) and are only ever served through the app, which checks first that
 * the person may see the listing.
 */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { MAX_PHOTOS_PER_LISTING } from '../src/services/photo.service.js';
import { createGcsStorage, createMemoryStorage } from '../src/services/storage.service.js';
import { MAX_IMAGE_BYTES } from '../src/middleware/upload.js';
import { UPLOADS_PER_HOUR } from '../src/middleware/rateLimit.js';
import { detectImageType, detectPdf } from '../src/utils/fileType.js';
import { prisma, resetDb } from './helpers/db.js';
import { app, getCsrfToken, login, postForm } from './helpers/http.js';
import { MISSING_ID, makeListing, makeUnit, person } from './helpers/applications.js';
import { HTML_NAMED_JPG, JPEG, PNG, SVG, WEBP, pngOfSize } from './helpers/images.js';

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

/** Lena (landlord) with a DRAFT listing, another landlord, Ada (admin), Sam (student). */
async function cast(status = 'DRAFT') {
  const [lena, lars, ada, sam] = await Promise.all([
    person('lena@example.com', 'LANDLORD'),
    person('lars@example.com', 'LANDLORD'),
    person('ada@scu.edu', 'ADMIN'),
    person('sam@scu.edu', 'STUDENT'),
  ]);
  const unit = await makeUnit(lena.user.id, { listed: false });
  const listing = await makeListing(unit.id, { status });
  return { lena, lars, ada, sam, unit, id: listing.id };
}

/** Upload the way /js/upload-form.js does: multipart, CSRF token in the header, JSON back. */
async function upload(p, listingId, buffer = PNG, filename = 'front.png') {
  const token = await getCsrfToken(p.agent, TOKEN_PAGE[p.user.role]);
  return p.agent
    .post(`/listings/${listingId}/photos`)
    .set('x-csrf-token', token)
    .set('Accept', 'application/json')
    .attach('photo', buffer, { filename, contentType: 'image/jpeg' }); // the browser's type is ignored
}

const form = (p, path) => postForm(p.agent, path, {}, { tokenFrom: TOKEN_PAGE[p.user.role] });
const photosOf = (listingId) =>
  prisma.listingPhoto.findMany({ where: { listingId }, orderBy: { position: 'asc' } });
const setStatus = (id, status) =>
  prisma.listing.update({
    where: { id },
    data: { status, submittedAt: status === 'DRAFT' ? null : new Date() },
  });

// --- tests -------------------------------------------------------------------

describe('file type checks (unit)', () => {
  it('recognizes JPEG, PNG, and WebP by their first bytes', () => {
    expect(detectImageType(JPEG)).toBe('image/jpeg');
    expect(detectImageType(PNG)).toBe('image/png');
    expect(detectImageType(WEBP)).toBe('image/webp');
  });

  it('refuses everything else: HTML, SVG, a PDF, GIF, an empty file, not a buffer', () => {
    for (const bad of [
      HTML_NAMED_JPG,
      SVG,
      Buffer.from('%PDF-1.7'),
      Buffer.from('GIF89a'),
      Buffer.from('RIFF\0\0\0\0WAVE'), // RIFF, but audio rather than WebP
      Buffer.alloc(0),
      'not a buffer',
      undefined,
    ]) {
      expect(detectImageType(bad)).toBeNull();
    }
  });

  it('detectPdf() is true only for bytes that start with %PDF-', () => {
    expect(detectPdf(Buffer.from('%PDF-1.7 ...'))).toBe(true);
    expect(detectPdf(PNG)).toBe(false);
    expect(detectPdf(undefined)).toBe(false);
  });
});

describe('storage (unit)', () => {
  it('the in-memory store saves, reads, and removes; a missing key reads as null', async () => {
    const store = createMemoryStorage();
    await store.save('a/b', PNG, 'image/png');
    expect((await store.read('a/b')).equals(PNG)).toBe(true);
    expect(await store.read('nope')).toBeNull();
    await store.remove('a/b');
    await store.remove('a/b'); // removing twice is fine
    expect(await store.read('a/b')).toBeNull();
  });

  it('the Google Cloud Storage store calls the bucket with the key, bytes, and content type', async () => {
    const calls = [];
    const file = (key) => ({
      save: async (buffer, options) => void calls.push(['save', key, buffer, options]),
      download: async () => {
        calls.push(['download', key]);
        if (key === 'missing') throw Object.assign(new Error('No such object'), { code: 404 });
        return [PNG];
      },
      delete: async (options) => void calls.push(['delete', key, options]),
    });
    const client = { bucket: (name) => ({ name, file }) };
    const store = createGcsStorage('my-bucket', client);

    await store.save('k', PNG, 'image/png');
    expect(calls[0]).toEqual(['save', 'k', PNG, { contentType: 'image/png', resumable: false }]);
    expect((await store.read('k')).equals(PNG)).toBe(true);
    expect(await store.read('missing')).toBeNull();
    await store.remove('k');
    expect(calls.at(-1)).toEqual(['delete', 'k', { ignoreNotFound: true }]);
  });
});

describe('uploading', () => {
  it('owner uploads a PNG to a draft: saved, stored, and shown on the listing page', async () => {
    const { lena, id } = await cast();
    const res = await upload(lena, id);
    expect(res.status).toBe(201);
    expect(res.body.location).toBe(`/listings/${id}`);

    const [photo] = await photosOf(id);
    expect(photo).toMatchObject({ contentType: 'image/png', byteSize: PNG.length, position: 0 });
    expect(res.body.photo).toEqual({ id: photo.id, url: `/listings/${id}/photos/${photo.id}` });
    // Stored under an id-based key, never the uploaded file name.
    expect(photo.storageKey).toBe(`listings/${id}/${photo.id}`);
    expect((await storage.read(photo.storageKey)).equals(PNG)).toBe(true);

    const page = await lena.get(`/listings/${id}`);
    expect(page.text).toContain(`src="/listings/${id}/photos/${photo.id}"`);
    const api = await lena.get(`/api/listings/${id}`);
    expect(api.body.listing.photos).toEqual([res.body.photo]);
  });

  it('accepts JPEG and WebP too, whatever the file is called; photos keep their upload order', async () => {
    const { lena, id } = await cast();
    expect((await upload(lena, id, JPEG, 'a.txt')).status).toBe(201);
    expect((await upload(lena, id, WEBP, 'b.png')).status).toBe(201);
    expect((await photosOf(id)).map((p) => [p.contentType, p.position])).toEqual([
      ['image/jpeg', 0],
      ['image/webp', 1],
    ]);
  });

  it('refuses a non-image named .jpg (and an SVG): 400, nothing saved or stored', async () => {
    const { lena, id } = await cast();
    for (const [bytes, name] of [
      [HTML_NAMED_JPG, 'photo.jpg'],
      [SVG, 'photo.svg'],
    ]) {
      const res = await upload(lena, id, bytes, name);
      expect(res.status, name).toBe(400);
      expect(res.body.error.message).toBe("That file isn't a JPEG, PNG, or WebP image.");
    }
    expect(await photosOf(id)).toEqual([]);
    expect(storage.size).toBe(0);
  });

  it('refuses a file one byte over 5 MB (413), and a request with no file (400)', async () => {
    const { lena, id } = await cast();
    expect((await upload(lena, id, pngOfSize(MAX_IMAGE_BYTES))).status).toBe(201);
    const big = await upload(lena, id, pngOfSize(MAX_IMAGE_BYTES + 1));
    expect(big.status).toBe(413);
    expect(big.body.error.message).toMatch(/over 5 MB/);

    const token = await getCsrfToken(lena.agent, TOKEN_PAGE.LANDLORD);
    const none = await lena.agent
      .post(`/listings/${id}/photos`)
      .set('x-csrf-token', token)
      .set('Accept', 'application/json')
      .field('note', 'no file');
    expect(none.status).toBe(400);
    expect(none.body.error.message).toBe('Choose a photo to upload.');
    expect(await photosOf(id)).toHaveLength(1);
  });

  it(`refuses photo ${MAX_PHOTOS_PER_LISTING + 1}: 409 TOO_MANY_PHOTOS`, async () => {
    const { lena, id } = await cast();
    for (let i = 0; i < MAX_PHOTOS_PER_LISTING; i += 1) {
      expect((await upload(lena, id)).status, `photo ${i + 1}`).toBe(201);
    }
    const res = await upload(lena, id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TOO_MANY_PHOTOS');
    expect(await photosOf(id)).toHaveLength(MAX_PHOTOS_PER_LISTING);
    expect(storage.size).toBe(MAX_PHOTOS_PER_LISTING);
  });

  it('two uploads at the same moment never go over the limit', async () => {
    const { lena, id } = await cast();
    for (let i = 0; i < MAX_PHOTOS_PER_LISTING - 1; i += 1) await upload(lena, id);
    const results = await Promise.all([upload(lena, id), upload(lena, id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await photosOf(id)).toHaveLength(MAX_PHOTOS_PER_LISTING);
    expect(storage.size).toBe(MAX_PHOTOS_PER_LISTING); // the refused file was cleaned up
  });

  it('photos are frozen once submitted: upload and delete are refused (409)', async () => {
    const { lena, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    for (const status of ['SUBMITTED', 'APPROVED', 'REJECTED', 'ARCHIVED']) {
      await setStatus(id, status);
      const up = await upload(lena, id);
      expect(up.status, status).toBe(409);
      expect(up.body.error.code).toBe('LISTING_NOT_EDITABLE');
      const del = await form(lena, `/listings/${id}/photos/${photo.id}/delete`);
      expect(del.status, status).toBe(409);
    }
    expect(await photosOf(id)).toHaveLength(1);

    // Returned for changes: editable again.
    await setStatus(id, 'CHANGES_REQUESTED');
    expect((await upload(lena, id)).status).toBe(201);
  });
});

describe('who can see a photo', () => {
  it('photo of a draft listing is 404 for a student, 200 for its landlord and an admin', async () => {
    const { lena, ada, sam, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    expect((await sam.get(photo.url)).status).toBe(404);
    expect((await lena.get(photo.url)).status).toBe(200);
    expect((await ada.get(photo.url)).status).toBe(200);
  });

  it('approved listing photo is 200 for a student, with the stored type and nosniff', async () => {
    const { lena, sam, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    await setStatus(id, 'APPROVED');

    const res = await sam.get(photo.url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(Buffer.from(res.body).equals(PNG)).toBe(true);

    // The listing page and the list of listings show it to the student.
    expect((await sam.get(`/listings/${id}`)).text).toContain(`src="${photo.url}"`);
    expect((await sam.get('/listings')).text).toContain(`src="${photo.url}"`);
    expect((await sam.get('/api/listings')).body.listings[0].photos).toEqual([photo]);
  });

  it('hidden again when the listing is archived or its landlord is suspended', async () => {
    const { lena, sam, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    await setStatus(id, 'APPROVED');
    await prisma.user.update({ where: { id: lena.user.id }, data: { status: 'SUSPENDED' } });
    expect((await sam.get(photo.url)).status).toBe(404);
    await prisma.user.update({ where: { id: lena.user.id }, data: { status: 'ACTIVE' } });
    await setStatus(id, 'ARCHIVED');
    expect((await sam.get(photo.url)).status).toBe(404);
  });

  it('a photo id from another listing, a missing id, and a malformed id', async () => {
    const { lena, sam, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    const otherUnit = await makeUnit(lena.user.id, { label: '3C', listed: false });
    const other = await makeListing(otherUnit.id, { status: 'APPROVED' });
    // The photo belongs to the draft, so asking for it through the approved listing is a 404.
    expect((await sam.get(`/listings/${other.id}/photos/${photo.id}`)).status).toBe(404);
    expect((await lena.get(`/listings/${id}/photos/${MISSING_ID}`)).status).toBe(404);
    expect((await lena.get(`/listings/${id}/photos/not-an-id`)).status).toBe(400);
  });

  it('a photo whose stored file is gone is a 404, not a crash', async () => {
    const { lena, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    storage.clear();
    expect((await lena.get(photo.url)).status).toBe(404);
  });
});

describe('who can change photos', () => {
  it('another landlord: 404 on upload, delete, and read of a draft photo', async () => {
    const { lena, lars, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    expect((await upload(lars, id)).status).toBe(404);
    expect((await form(lars, `/listings/${id}/photos/${photo.id}/delete`)).status).toBe(404);
    expect((await lars.get(photo.url)).status).toBe(404);
    expect(await photosOf(id)).toHaveLength(1);
    expect(storage.size).toBe(1);
  });

  it('a student or an admin cannot upload or delete (403)', async () => {
    const { lena, ada, sam, id } = await cast('APPROVED');
    await setStatus(id, 'DRAFT');
    const { photo } = (await upload(lena, id)).body;
    for (const p of [sam, ada]) {
      expect((await upload(p, id)).status, p.user.role).toBe(403);
      expect((await form(p, `/listings/${id}/photos/${photo.id}/delete`)).status).toBe(403);
    }
    expect(await photosOf(id)).toHaveLength(1);
  });

  it('logged-out visitors go to login (401 for JSON); an upload without a CSRF token is refused', async () => {
    const { lena, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    const anon = request.agent(app);
    const page = await anon.get(photo.url);
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe('/login');
    expect((await anon.get(photo.url).set('Accept', 'application/json')).status).toBe(401);

    const noToken = await lena.agent
      .post(`/listings/${id}/photos`)
      .set('Accept', 'application/json')
      .attach('photo', PNG, 'front.png');
    expect(noToken.status).toBe(403);
    expect(await photosOf(id)).toHaveLength(1);
  });

  it('a missing listing is a 404; a malformed id is a 400', async () => {
    const { lena } = await cast();
    expect((await upload(lena, MISSING_ID)).status).toBe(404);
    expect((await upload(lena, 'not-an-id')).status).toBe(400);
  });
});

describe('deleting', () => {
  it('the owner deletes a photo: the row and the stored file are both gone', async () => {
    const { lena, id } = await cast();
    const first = (await upload(lena, id)).body.photo;
    const second = (await upload(lena, id, JPEG)).body.photo;

    const res = await form(lena, `/listings/${id}/photos/${first.id}/delete`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/listings/${id}`);
    expect((await photosOf(id)).map((p) => p.id)).toEqual([second.id]);
    expect(storage.size).toBe(1);
    expect((await lena.get(first.url)).status).toBe(404);

    // Deleting it again (a stale click) is a 404.
    expect((await form(lena, `/listings/${id}/photos/${first.id}/delete`)).status).toBe(404);
  });
});

describe('the listing page', () => {
  it('the owner of an editable listing sees the upload form and a remove button', async () => {
    const { lena, ada, id } = await cast();
    const { photo } = (await upload(lena, id)).body;
    const page = (await lena.get(`/listings/${id}`)).text;
    expect(page).toContain(`action="/listings/${id}/photos"`);
    expect(page).toContain('/js/upload-form.js');
    expect(page).toContain(`action="/listings/${id}/photos/${photo.id}/delete"`);

    // An admin sees the photo but no way to change it; neither does the owner once submitted.
    const adminPage = (await ada.get(`/listings/${id}`)).text;
    expect(adminPage).toContain(`src="${photo.url}"`);
    expect(adminPage).not.toContain(`action="/listings/${id}/photos"`);
    await setStatus(id, 'SUBMITTED');
    expect((await lena.get(`/listings/${id}`)).text).not.toContain(
      `action="/listings/${id}/photos"`,
    );
  });
});

describe('upload rate limit', () => {
  it(`refuses upload ${UPLOADS_PER_HOUR + 1} in an hour with 429, before the file is read`, async () => {
    const { lena, id } = await cast();
    // A fresh app, so this test has its own counter. Refused files count too: each one was
    // still read into memory, and the limit is there to protect memory.
    const own = createApp({ storage: createMemoryStorage() });
    const agent = request.agent(own);
    await login(agent, 'lena@example.com');
    const token = await getCsrfToken(agent, '/dashboard/landlord');
    const send = (bytes) =>
      agent
        .post(`/listings/${id}/photos`)
        .set('x-csrf-token', token)
        .set('Accept', 'application/json')
        .attach('photo', bytes, 'photo.jpg');

    for (let i = 1; i <= UPLOADS_PER_HOUR; i += 1) {
      expect((await send(HTML_NAMED_JPG)).status, `upload ${i}`).toBe(400);
    }
    const blocked = await send(PNG);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.message).toBe(
      `You can upload up to ${UPLOADS_PER_HOUR} files per hour. Please try again later.`,
    );
    expect(await photosOf(id)).toEqual([]);
    void lena;
  });

  it('the limit is per landlord: another landlord can still upload', async () => {
    const { lena, id } = await cast();
    const own = createApp({ storage: createMemoryStorage() });
    const agentFor = async (email) => {
      const agent = request.agent(own);
      await login(agent, email);
      return { agent, token: await getCsrfToken(agent, '/dashboard/landlord') };
    };
    const lars = await agentFor('lars@example.com');
    const lenaAgent = await agentFor('lena@example.com');
    const send = ({ agent, token }, listingId, bytes = HTML_NAMED_JPG) =>
      agent
        .post(`/listings/${listingId}/photos`)
        .set('x-csrf-token', token)
        .set('Accept', 'application/json')
        .attach('photo', bytes, 'photo.jpg');
    for (let i = 0; i < UPLOADS_PER_HOUR; i += 1) await send(lenaAgent, id);
    expect((await send(lenaAgent, id, PNG)).status).toBe(429);

    const larsUser = await prisma.user.findUnique({ where: { email: 'lars@example.com' } });
    const larsUnit = await makeUnit(larsUser.id, { label: '9Z', listed: false });
    const larsListing = await makeListing(larsUnit.id, { status: 'DRAFT' });
    expect((await send(lars, larsListing.id, PNG)).status).toBe(201);
    void lena;
  });
});

describe('uploads turned off (no storage configured)', () => {
  it('uploading is a 503, and the page says photos are unavailable', async () => {
    const { lena, id } = await cast();
    const offApp = createApp({ storage: null });
    const agent = request.agent(offApp);
    await login(agent, 'lena@example.com');
    const token = await getCsrfToken(agent, '/dashboard/landlord');
    const res = await agent
      .post(`/listings/${id}/photos`)
      .set('x-csrf-token', token)
      .set('Accept', 'application/json')
      .attach('photo', PNG, 'front.png');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPLOADS_DISABLED');

    const page = (await agent.get(`/listings/${id}`)).text;
    expect(page).toContain('Photo uploads are turned off');
    expect(page).not.toContain(`action="/listings/${id}/photos"`);
    void lena;
  });
});
