/**
 * The map page (roadmap A5 part 2). The pins come from GET /api/map/listings,
 * which tests/browseFilters.test.js covers; this file covers the page, who may
 * open it, and the security headers the map needs.
 */
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from './helpers/db.js';
import { app } from './helpers/http.js';
import { makeListing, person } from './helpers/applications.js';

beforeEach(resetDb);

const students = () => person('sam@scu.edu', 'STUDENT');

describe('GET /map', () => {
  it('a student gets the map page, with Leaflet and the map script from this site', async () => {
    const sam = await students();
    const res = await sam.get('/map');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<link rel="stylesheet" href="/vendor/leaflet/leaflet.css">');
    expect(res.text).toContain('<script src="/vendor/leaflet/leaflet.js" defer></script>');
    expect(res.text).toContain('<script src="/js/map.js" defer></script>');
    expect(res.text).toContain('id="map"');
    expect(res.text).toContain('data-feed="/api/map/listings"');
    expect(res.text).toContain('OpenStreetMap');
    // No script comes from anywhere else, and none is written into the page itself.
    expect(res.text).not.toMatch(/<script(?![^>]*\ssrc="\/)/);
  });

  it('passes the filters on to the map data, and shows them in the form', async () => {
    const sam = await students();
    const res = await sam.get('/map?maxMiles=1.5&minBeds=2&maxRent=');
    expect(res.status).toBe(200);
    expect(res.text).toContain('data-feed="/api/map/listings?maxMiles=1.5&amp;minBeds=2"');
    expect(res.text).toContain('value="1.5"');
    expect(res.text).toContain('href="/listings?maxMiles=1.5&amp;minBeds=2"'); // the same filters as a list
  });

  it('a bad filter is a 400 with the message, and no map data is requested', async () => {
    const sam = await students();
    const res = await sam.get('/map?maxMiles=abc');
    expect(res.status).toBe(400);
    expect(res.text).toContain('Distance must be a number.');
    expect(res.text).toContain('value="abc"');
    expect(res.text).not.toContain('data-feed=');
  });

  it('is for students: a landlord and an admin get 403; a logged-out visitor goes to login', async () => {
    const lena = await person('lena@example.com', 'LANDLORD');
    const ada = await person('ada@scu.edu', 'ADMIN');
    expect((await lena.get('/map')).status).toBe(403);
    expect((await ada.get('/map')).status).toBe(403);
    const anon = await request(app).get('/map');
    expect(anon.status).toBe(302);
    expect(anon.headers.location).toBe('/login');
  });
});

describe('listings without a map location (review fix)', () => {
  it('the map data says how many matching listings have no location, and the script shows it', async () => {
    const sam = await students();
    const lena = await person('lena@example.com', 'LANDLORD');
    const listed = async (title, at = {}) => {
      const property = await prisma.property.create({
        data: {
          ownerId: lena.user.id,
          name: title,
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
          bedrooms: 1,
          beds: 2,
          bathrooms: 1,
          rentCents: 200000,
        },
      });
      await makeListing(unit.id, { title });
    };
    await listed('Located', { latitude: 37.352, longitude: -121.944 });
    await listed('Unlocated one');
    await listed('Unlocated two');

    const feed = (await sam.get('/api/map/listings')).body;
    expect(feed.listings.map((l) => l.title)).toEqual(['Located']);
    expect(feed.unmappedCount).toBe(2);
    // With a distance filter the list leaves them out too, so there is nothing to explain.
    expect((await sam.get('/api/map/listings?maxMiles=5')).body.unmappedCount).toBe(0);

    const source = readFileSync(new URL('../src/public/js/map.js', import.meta.url), 'utf8');
    expect(source).toContain('unmappedCount');
    expect(source).toContain('no map location (see the list)');
  });
});

describe('links to the map', () => {
  it('the student dashboard and the list of listings link to it (the list keeps its filters)', async () => {
    const sam = await students();
    expect((await sam.get('/dashboard/student')).text).toContain('href="/map"');
    expect((await sam.get('/listings')).text).toContain('href="/map"');
    expect((await sam.get('/listings?maxMiles=2')).text).toContain('href="/map?maxMiles=2"');
  });
});

describe('what the browser is allowed to load', () => {
  it('map tiles may come from OpenStreetMap; scripts only from this site', async () => {
    const sam = await students();
    const csp = (await sam.get('/map')).headers['content-security-policy'];
    const directive = (name) =>
      csp
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `));
    expect(directive('img-src')).toBe("img-src 'self' data: https://tile.openstreetmap.org");
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(directive('connect-src') ?? directive('default-src')).toBe("default-src 'self'");
  });

  it('Leaflet is served from this site (no CDN)', async () => {
    for (const [path, type] of [
      ['/vendor/leaflet/leaflet.js', /javascript/],
      ['/vendor/leaflet/leaflet.css', /css/],
      ['/vendor/leaflet/images/marker-icon.png', /png/],
      ['/js/map.js', /javascript/],
    ]) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers['content-type'], path).toMatch(type);
    }
  });

  it('tiles are asked for with a Referer (OpenStreetMap refuses requests without one); the rest of the site still sends none', async () => {
    const sam = await students();
    // The site-wide policy stays strict...
    expect((await sam.get('/map')).headers['referrer-policy']).toBe('no-referrer');
    // ...and only the tile images opt in, sending the site's address (never the page path).
    const source = readFileSync(new URL('../src/public/js/map.js', import.meta.url), 'utf8');
    expect(source).toContain("referrerPolicy: 'strict-origin-when-cross-origin'");
  });

  it('the map script builds its popups from text, never from HTML strings', () => {
    const source = readFileSync(new URL('../src/public/js/map.js', import.meta.url), 'utf8');
    expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
    expect(source).toContain('textContent');
  });
});
