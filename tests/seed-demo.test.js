/**
 * The demo listings script (roadmap A6): invented places near SCU, safe to run
 * again, and never changes or deletes anything that is already there.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_LANDLORD_EMAIL, DEMO_PROPERTIES } from '../scripts/demo-data.js';
import { seedDemo } from '../scripts/seed-demo.js';
import { SCU_LOCATION, haversineMiles } from '../src/utils/geo.js';
import { listingSchema } from '../src/validation/listing.schemas.js';
import { createUser, prisma, resetDb } from './helpers/db.js';
import { login, newAgent } from './helpers/http.js';
import { person } from './helpers/applications.js';

beforeEach(resetDb);

const UNIT_COUNT = DEMO_PROPERTIES.reduce((n, p) => n + p.units.length, 0);
const admin = () => createUser({ email: 'ada@scu.edu', role: 'ADMIN' });
const counts = async () => ({
  users: await prisma.user.count(),
  properties: await prisma.property.count(),
  units: await prisma.unit.count(),
  listings: await prisma.listing.count(),
  events: await prisma.listingEvent.count(),
});

describe('the demo data itself', () => {
  it('is 8 invented properties, each with a map location within 3 miles of SCU', () => {
    expect(DEMO_PROPERTIES).toHaveLength(8);
    expect(new Set(DEMO_PROPERTIES.map((p) => p.name)).size).toBe(8);
    for (const p of DEMO_PROPERTIES) {
      const miles = haversineMiles(SCU_LOCATION, { lat: p.latitude, lng: p.longitude });
      expect(miles, p.name).toBeLessThan(3);
      expect(p.description, p.name).toMatch(/demo/i); // says it is not a real place
    }
  });

  it('no address could be a real home: no house number, and each one says (demo)', () => {
    for (const p of DEMO_PROPERTIES) {
      expect(p.address, p.name).toMatch(/\(demo\)$/);
      expect(p.address, p.name).not.toMatch(/\d/);
    }
  });

  it('pins are rounded to about a block (3 decimal places), not placed on one house', () => {
    for (const p of DEMO_PROPERTIES) {
      for (const value of [p.latitude, p.longitude]) {
        expect(Math.round(value * 1000) / 1000, p.name).toBe(value);
      }
    }
  });

  it('every unit and listing would pass the same rules as the forms', () => {
    expect(UNIT_COUNT).toBeGreaterThanOrEqual(10);
    for (const p of DEMO_PROPERTIES) {
      expect(new Set(p.units.map((u) => u.label)).size, p.name).toBe(p.units.length);
      for (const u of p.units) {
        expect(Number.isInteger(u.rentCents) && u.rentCents > 0, u.label).toBe(true);
        expect(u.beds >= 1 && u.beds <= 16 && u.bedrooms >= 0, u.label).toBe(true);
        const parsed = listingSchema.safeParse({
          ...u.listing,
          leaseMonths: `${u.listing.leaseMonths}`,
        });
        expect(parsed.success, `${p.name} ${u.label}`).toBe(true);
      }
    }
  });
});

describe('seed:demo', () => {
  it('needs an admin first (someone has to be on record as approving), and creates nothing without one', async () => {
    const result = await seedDemo(prisma);
    expect(result.status).toBe('needs-admin');
    expect(await counts()).toEqual({ users: 0, properties: 0, units: 0, listings: 0, events: 0 });
  });

  it('first run: a demo landlord, 8 properties, their units, and an approved listing for each unit', async () => {
    const ada = await admin();
    const result = await seedDemo(prisma);
    expect(result).toEqual({
      status: 'ok',
      created: { properties: 8, units: UNIT_COUNT, listings: UNIT_COUNT },
      existing: { properties: 0, units: 0, listings: 0 },
    });

    const landlord = await prisma.user.findUnique({ where: { email: DEMO_LANDLORD_EMAIL } });
    expect(landlord).toMatchObject({ role: 'LANDLORD', status: 'ACTIVE' });
    const listings = await prisma.listing.findMany({
      include: { events: { orderBy: { createdAt: 'asc' } } },
    });
    expect(listings).toHaveLength(UNIT_COUNT);
    for (const listing of listings) {
      expect(listing.status).toBe('APPROVED');
      // The history reads like a real one: drafted and submitted by the landlord, approved by an admin.
      expect(listing.events.map((e) => [e.actorType, e.fromStatus, e.toStatus])).toEqual([
        ['OWNER', null, 'DRAFT'],
        ['OWNER', 'DRAFT', 'SUBMITTED'],
        ['ADMIN', 'SUBMITTED', 'APPROVED'],
      ]);
      expect(listing.events[2].actorId).toBe(ada.id);
      expect(listing.events[2].comment).toMatch(/demo/i);
    }
  });

  it('second run creates nothing and changes nothing', async () => {
    await admin();
    await seedDemo(prisma);
    const before = await counts();
    const stamps = async () =>
      (await prisma.listing.findMany({ orderBy: { id: 'asc' } })).map((l) => +l.updatedAt);
    const stampsBefore = await stamps();

    const again = await seedDemo(prisma);
    expect(again).toEqual({
      status: 'ok',
      created: { properties: 0, units: 0, listings: 0 },
      existing: { properties: 8, units: UNIT_COUNT, listings: UNIT_COUNT },
    });
    expect(await counts()).toEqual(before);
    expect(await stamps()).toEqual(stampsBefore);
  });

  it('fills in only what is missing, and never recreates a listing someone archived', async () => {
    await admin();
    await seedDemo(prisma);
    const [first, second] = await prisma.listing.findMany({ orderBy: { id: 'asc' }, take: 2 });
    await prisma.listing.update({ where: { id: first.id }, data: { status: 'ARCHIVED' } });
    await prisma.listingEvent.deleteMany({ where: { listingId: second.id } });
    await prisma.listing.delete({ where: { id: second.id } }); // as if it had never been created

    const again = await seedDemo(prisma);
    expect(again.created).toEqual({ properties: 0, units: 0, listings: 1 });
    expect((await prisma.listing.findUnique({ where: { id: first.id } })).status).toBe('ARCHIVED');
    expect(await prisma.listing.count({ where: { unitId: first.unitId } })).toBe(1);
  });

  it("does not touch other landlords' data, even a property with the same name", async () => {
    await admin();
    const lena = await createUser({ email: 'lena@example.com', role: 'LANDLORD' });
    const theirs = await prisma.property.create({
      data: {
        ownerId: lena.id,
        name: DEMO_PROPERTIES[0].name,
        address: '1 Real St',
        city: 'Santa Clara',
        postalCode: '95050',
      },
    });
    await seedDemo(prisma);
    expect(await prisma.property.findUnique({ where: { id: theirs.id } })).toEqual(theirs);
    expect(await prisma.unit.count({ where: { propertyId: theirs.id } })).toBe(0);
    expect(await prisma.property.count()).toBe(9);
  });

  it('stops without changing anything if the demo email belongs to someone who is not a landlord', async () => {
    await admin();
    await createUser({ email: DEMO_LANDLORD_EMAIL, role: 'STUDENT' });
    expect((await seedDemo(prisma)).status).toBe('conflict');
    expect(await prisma.property.count()).toBe(0);
    expect((await prisma.user.findUnique({ where: { email: DEMO_LANDLORD_EMAIL } })).role).toBe(
      'STUDENT',
    );
  });

  it('the demo landlord can log in only when a password was given; a second run never resets it', async () => {
    await admin();
    await seedDemo(prisma, { password: 'a-long-demo-password' });
    const before = await prisma.user.findUnique({ where: { email: DEMO_LANDLORD_EMAIL } });
    await seedDemo(prisma, { password: 'another-long-password' });
    const after = await prisma.user.findUnique({ where: { email: DEMO_LANDLORD_EMAIL } });
    expect(after.passwordHash).toBe(before.passwordHash);

    const agent = newAgent();
    await login(agent, DEMO_LANDLORD_EMAIL, 'a-long-demo-password');
    expect((await agent.get('/listings')).status).toBe(200);
    await expect(seedDemo(prisma, { password: 'short' })).rejects.toThrow();
  });

  it('students see the demo listings in the list and on the map', async () => {
    await admin();
    await seedDemo(prisma);
    const sam = await person('sam@scu.edu', 'STUDENT');
    const list = (await sam.get('/api/listings')).body.listings;
    expect(list).toHaveLength(UNIT_COUNT);
    expect(list.every((l) => l.distanceMiles !== null && l.distanceMiles < 3)).toBe(true);
    expect((await sam.get('/api/map/listings')).body.listings).toHaveLength(UNIT_COUNT);
    expect((await sam.get('/api/listings?maxMiles=0.6')).body.listings.length).toBeGreaterThan(0);
  });
});
