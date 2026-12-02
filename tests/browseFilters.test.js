/**
 * Browsing with filters (roadmap A5 part 1): price per person, how many people a
 * place fits, and distance from campus; plus the JSON feed the map page reads.
 * The filters only ever narrow what a student may already see.
 */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createUser, prisma, resetDb } from './helpers/db.js';
import { app } from './helpers/http.js';
import { makeListing, person } from './helpers/applications.js';

beforeEach(resetDb);

// --- helpers -----------------------------------------------------------------

/**
 * A property with one unit and an APPROVED listing, inserted directly.
 * Distances from SCU: NEAR 0.32 mi, MID 0.93 mi, DIRIDON 2.43 mi, FAR 4.06 mi.
 */
const NEAR = { latitude: 37.352, longitude: -121.944 };
const MID = { latitude: 37.3382, longitude: -121.93 };
const DIRIDON = { latitude: 37.3297, longitude: -121.9026 };
const FAR = { latitude: 37.403, longitude: -121.97 };

async function place(
  ownerId,
  title,
  {
    at = {},
    rentCents = 400000,
    utilitiesCents = 0,
    beds = 4,
    status = 'APPROVED',
    unitStatus = 'AVAILABLE',
  } = {},
) {
  const property = await prisma.property.create({
    data: {
      ownerId,
      name: `${title} House`,
      address: '1 Main St',
      city: 'Santa Clara',
      postalCode: '95050',
      ...at,
    },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      label: 'A',
      bedrooms: 2,
      beds,
      bathrooms: 1,
      rentCents,
      utilitiesCents,
      status: unitStatus,
    },
  });
  const listing = await makeListing(unit.id, { status, title });
  return listing.id;
}

async function cast() {
  const [lena, sam, ada] = await Promise.all([
    person('lena@example.com', 'LANDLORD'),
    person('sam@scu.edu', 'STUDENT'),
    person('ada@scu.edu', 'ADMIN'),
  ]);
  return { lena, sam, ada };
}

/** Titles a student gets back from the JSON list for a query string. */
const titles = async (p, query = '') =>
  (await p.get(`/api/listings${query}`)).body.listings.map((l) => l.title);

// --- tests -------------------------------------------------------------------

describe('distance on each listing', () => {
  it('a located listing says how far it is from SCU; an unlocated one says nothing', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near', { at: NEAR, rentCents: 100000 });
    await place(lena.user.id, 'Nowhere', { rentCents: 200000 });

    const { listings } = (await sam.get('/api/listings')).body;
    expect(listings.map((l) => [l.title, l.distanceMiles])).toEqual([
      ['Near', 0.3],
      ['Nowhere', null],
    ]);
    const page = (await sam.get('/listings')).text;
    expect(page).toContain('0.3 mi from SCU');
    expect(page.match(/mi from SCU/g)).toHaveLength(1);
  });
});

describe('filters', () => {
  it('maxRent keeps only listings at or under that price per person', async () => {
    const { lena, sam } = await cast();
    // $4,000 for 4 people = $1,000 each; $3,000 for 2 = $1,500 each; $4,150 total for 4 = $1,037.50 each.
    await place(lena.user.id, 'Thousand', { rentCents: 400000, beds: 4 });
    await place(lena.user.id, 'Fifteen hundred', { rentCents: 300000, beds: 2 });
    await place(lena.user.id, 'With utilities', {
      rentCents: 400000,
      utilitiesCents: 15000,
      beds: 4,
    });

    expect(await titles(sam, '?maxRent=1000')).toEqual(['Thousand']);
    expect(await titles(sam, '?maxRent=999.99')).toEqual([]);
    expect((await titles(sam, '?maxRent=$1,037.50')).sort()).toEqual([
      'Thousand',
      'With utilities',
    ]);
    expect(await titles(sam, '?maxRent=1500')).toHaveLength(3);
  });

  it('minBeds keeps places that fit at least that many people', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Fits two', { beds: 2, rentCents: 100000 });
    await place(lena.user.id, 'Fits four', { beds: 4, rentCents: 200000 });
    expect(await titles(sam, '?minBeds=3')).toEqual(['Fits four']);
    expect(await titles(sam, '?minBeds=2')).toEqual(['Fits two', 'Fits four']);
    expect(await titles(sam, '?minBeds=5')).toEqual([]);
  });

  it('maxMiles keeps places within that distance of SCU', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near', { at: NEAR, rentCents: 100000 });
    await place(lena.user.id, 'Mid', { at: MID, rentCents: 200000 });
    await place(lena.user.id, 'Diridon', { at: DIRIDON, rentCents: 300000 });
    await place(lena.user.id, 'Far', { at: FAR, rentCents: 400000 });
    expect(await titles(sam, '?maxMiles=1')).toEqual(['Near', 'Mid']);
    expect(await titles(sam, '?maxMiles=0.5')).toEqual(['Near']);
    expect(await titles(sam, '?maxMiles=2.5')).toEqual(['Near', 'Mid', 'Diridon']);
    expect(await titles(sam, '?maxMiles=50')).toHaveLength(4);
  });

  it('unlocated listings: kept without a distance filter, dropped with one', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near', { at: NEAR, rentCents: 100000 });
    await place(lena.user.id, 'Nowhere', { rentCents: 200000 });
    expect(await titles(sam)).toEqual(['Near', 'Nowhere']);
    expect(await titles(sam, '?minBeds=1')).toEqual(['Near', 'Nowhere']);
    expect(await titles(sam, '?maxMiles=50')).toEqual(['Near']);
  });

  it('filters combine, and blank boxes from the form mean "no filter"', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near cheap small', { at: NEAR, rentCents: 100000, beds: 2 });
    await place(lena.user.id, 'Near pricey big', { at: NEAR, rentCents: 800000, beds: 4 });
    await place(lena.user.id, 'Far cheap big', { at: FAR, rentCents: 200000, beds: 4 });
    expect(await titles(sam, '?maxMiles=1&minBeds=4&maxRent=2500')).toEqual(['Near pricey big']);
    expect(await titles(sam, '?maxMiles=1&minBeds=4&maxRent=1500')).toEqual([]);
    expect(await titles(sam, '?maxRent=&maxMiles=&minBeds=')).toHaveLength(3);
  });

  it('bad filters are a 400 with a message for that box, and the page keeps what was typed', async () => {
    const { sam } = await cast();
    for (const [query, field] of [
      ['maxMiles=abc', 'maxMiles'],
      ['maxMiles=0', 'maxMiles'],
      ['maxMiles=51', 'maxMiles'],
      ['maxRent=-1', 'maxRent'],
      ['maxRent=12.345', 'maxRent'],
      ['maxRent=cheap', 'maxRent'],
      ['minBeds=0', 'minBeds'],
      ['minBeds=17', 'minBeds'],
      ['minBeds=2.5', 'minBeds'],
    ]) {
      const res = await sam.get(`/api/listings?${query}`);
      expect(res.status, query).toBe(400);
      expect(Object.keys(res.body.error.details), query).toEqual([field]);
    }
    const page = await sam.get('/listings?maxMiles=abc&maxRent=1200');
    expect(page.status).toBe(400);
    expect(page.text).toContain('Distance must be a number.');
    expect(page.text).toContain('value="abc"');
    expect(page.text).toContain('value="1200"');
  });

  it('filters never reveal drafts, archived listings, leased units, or a suspended landlord', async () => {
    const { lena, sam } = await cast();
    const lars = {
      user: await createUser({ email: 'lars@example.com', role: 'LANDLORD', status: 'SUSPENDED' }),
    };
    await place(lena.user.id, 'Open', { at: NEAR });
    await place(lena.user.id, 'Draft', { at: NEAR, status: 'DRAFT' });
    await place(lena.user.id, 'Archived', { at: NEAR, status: 'ARCHIVED' });
    await place(lena.user.id, 'Leased', { at: NEAR, unitStatus: 'LEASED' });
    await place(lars.user.id, 'Suspended', { at: NEAR });
    for (const query of ['', '?maxMiles=50', '?maxRent=100000', '?minBeds=1']) {
      expect(await titles(sam, query), query).toEqual(['Open']);
    }
    expect(
      (await sam.get('/api/map/listings?maxMiles=50')).body.listings.map((l) => l.title),
    ).toEqual(['Open']);
  });

  it("a landlord's and an admin's lists ignore the filters", async () => {
    const { lena, ada } = await cast();
    await place(lena.user.id, 'Far', { at: FAR });
    for (const p of [lena, ada]) {
      expect(await titles(p, '?maxMiles=1')).toEqual(['Far']);
      expect((await p.get('/listings?maxMiles=abc')).status).toBe(200);
    }
  });
});

describe('listings without a map location (review fix)', () => {
  it('a distance filter says how many listings it left out for having no map location', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near', { at: NEAR, rentCents: 100000 });
    await place(lena.user.id, 'Nowhere', { rentCents: 200000 });
    await place(lena.user.id, 'Nowhere pricey', { rentCents: 900000 });

    const api = (await sam.get('/api/listings?maxMiles=5')).body;
    expect(api.listings.map((l) => l.title)).toEqual(['Near']);
    expect(api.withoutLocation).toBe(2);
    const page = (await sam.get('/listings?maxMiles=5')).text;
    expect(page).toContain(
      '2 listings have no map location, so the distance filter leaves them out.',
    );

    // Only the ones that match the other filters are counted.
    expect((await sam.get('/api/listings?maxMiles=5&maxRent=1000')).body.withoutLocation).toBe(1);
    expect((await sam.get('/listings?maxMiles=5&maxRent=1000')).text).toContain(
      '1 listing has no map location, so the distance filter leaves it out.',
    );
    // Without a distance filter nothing is left out, and nothing is said.
    expect((await sam.get('/api/listings')).body.withoutLocation).toBe(0);
    expect((await sam.get('/listings')).text).not.toContain('no map location, so');
  });

  it("the landlord's property form explains what a map location is for", async () => {
    const { lena } = await cast();
    const form = (await lena.get('/properties/new')).text;
    expect(form).toContain('Add a map location so students can find this place on the map');
  });
});

describe('the filter form', () => {
  it('shows what is filled in, a count, and a way to clear', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near', { at: NEAR });
    await place(lena.user.id, 'Far', { at: FAR });
    const page = (await sam.get('/listings?maxMiles=1')).text;
    expect(page).toContain('name="maxMiles"');
    expect(page).toContain('value="1"');
    expect(page).toContain('1 of 2 listings');
    expect(page).toContain('href="/listings"');
    expect(page).not.toContain('Far');

    const none = (await sam.get('/listings?maxMiles=0.1')).text;
    expect(none).toContain('No listings match these filters');
  });
});

describe('map data: GET /api/map/listings', () => {
  it('lists only located listings, with what a map pin needs', async () => {
    const { lena, sam } = await cast();
    const nearId = await place(lena.user.id, 'Near', { at: NEAR, rentCents: 400000, beds: 4 });
    await place(lena.user.id, 'Nowhere', { rentCents: 100000 });
    const res = await sam.get('/api/map/listings');
    expect(res.status).toBe(200);
    expect(res.body.listings).toEqual([
      {
        id: nearId,
        title: 'Near',
        url: `/listings/${nearId}`,
        lat: NEAR.latitude,
        lng: NEAR.longitude,
        perPersonCents: 100000,
        rentCents: 400000,
        beds: 4,
        distanceMiles: 0.3,
      },
    ]);
    expect(res.body.campus).toEqual({ lat: 37.3496, lng: -121.939 });
  });

  it('takes the same filters as the list, and refuses bad ones', async () => {
    const { lena, sam } = await cast();
    await place(lena.user.id, 'Near', { at: NEAR, rentCents: 400000 });
    await place(lena.user.id, 'Far', { at: FAR, rentCents: 200000 });
    const pins = async (query) =>
      (await sam.get(`/api/map/listings${query}`)).body.listings.map((l) => l.title);
    expect(await pins('?maxMiles=1')).toEqual(['Near']);
    expect(await pins('?maxRent=600')).toEqual(['Far']);
    expect((await sam.get('/api/map/listings?maxMiles=abc')).status).toBe(400);
  });

  it('is for students: a landlord and an admin get 403, a logged-out visitor 401', async () => {
    const { lena, ada } = await cast();
    expect((await lena.get('/api/map/listings')).status).toBe(403);
    expect((await ada.get('/api/map/listings')).status).toBe(403);
    expect((await request(app).get('/api/map/listings')).status).toBe(401);
  });
});
