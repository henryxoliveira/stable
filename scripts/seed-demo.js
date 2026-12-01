/**
 * Demo listings for presentations and local development (roadmap A6).
 *
 *   npm run seed:demo
 *   DEMO_LANDLORD_PASSWORD='…' npm run seed:demo   # also lets you log in as the demo landlord
 *
 * Adds a demo landlord, the invented properties in scripts/demo-data.js, their
 * units, and one APPROVED listing per unit, so students have something to
 * browse, filter, and see on the map. Nothing is scraped from any website.
 *
 * Safe to run again, and safe on a database that already has real data:
 *   - It only ADDS rows that are missing. It never updates or deletes anything,
 *     so a listing someone archived stays archived and edits are kept.
 *   - It only looks at properties owned by the demo landlord, so another
 *     landlord's property with the same name is left alone.
 *   - It needs one admin to exist first (run seed:admin): each listing's history
 *     records who approved it, like a listing approved through the app.
 */
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { hashPassword } from '../src/services/auth.service.js';
import { DEMO_LANDLORD_EMAIL, DEMO_PROPERTIES } from './demo-data.js';

const passwordSchema = z
  .string()
  .min(12, { error: 'DEMO_LANDLORD_PASSWORD must be at least 12 characters.' })
  .max(128)
  .optional();

const APPROVAL_NOTE = 'Demo listing added by the seed:demo script.';

/**
 * Find the demo landlord, or create them. `null` means the email belongs to
 * someone who is not a landlord, and nothing should be done.
 */
async function demoLandlord(prisma, password) {
  const existing = await prisma.user.findUnique({ where: { email: DEMO_LANDLORD_EMAIL } });
  if (existing) return existing.role === 'LANDLORD' ? existing : null;
  // Without a password, the account gets a long random one that nobody knows:
  // it owns the demo listings but can't be logged in to.
  const secret = password ?? randomBytes(32).toString('hex');
  return prisma.user.create({
    data: {
      email: DEMO_LANDLORD_EMAIL,
      passwordHash: await hashPassword(secret),
      role: 'LANDLORD',
      status: 'ACTIVE',
    },
  });
}

/** An APPROVED listing with the three history rows a real one would have. */
async function createApprovedListing(tx, { unitId, listing, landlordId, adminId, now }) {
  const created = await tx.listing.create({
    data: {
      unitId,
      status: 'APPROVED',
      title: listing.title,
      description: listing.description,
      availableFrom: new Date(`${listing.availableFrom}T00:00:00.000Z`),
      leaseMonths: listing.leaseMonths,
      submittedAt: now,
    },
  });
  const step = (actorId, actorType, fromStatus, toStatus, offsetMs, comment = null) => ({
    listingId: created.id,
    actorId,
    actorType,
    fromStatus,
    toStatus,
    comment,
    createdAt: new Date(now.getTime() + offsetMs), // 1 ms apart so the history sorts in order
  });
  await tx.listingEvent.createMany({
    data: [
      step(landlordId, 'OWNER', null, 'DRAFT', 0),
      step(landlordId, 'OWNER', 'DRAFT', 'SUBMITTED', 1),
      step(adminId, 'ADMIN', 'SUBMITTED', 'APPROVED', 2, APPROVAL_NOTE),
    ],
  });
}

/**
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {{ password?: string, now?: Date }} [options]
 *   `password`: lets someone log in as the demo landlord (only used when the account is created)
 * @returns {Promise<{ status: 'ok'|'needs-admin'|'conflict', created?: object, existing?: object }>}
 *   ok           - `created` and `existing` count properties, units, and listings
 *   needs-admin  - there is no active admin yet; nothing changed
 *   conflict     - the demo email belongs to a non-landlord; nothing changed
 */
export async function seedDemo(prisma, { password, now = new Date() } = {}) {
  const checkedPassword = passwordSchema.parse(password);

  const admin = await prisma.user.findFirst({
    where: { role: 'ADMIN', status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!admin) return { status: 'needs-admin' };

  const landlord = await demoLandlord(prisma, checkedPassword);
  if (!landlord) return { status: 'conflict' };

  const created = { properties: 0, units: 0, listings: 0 };
  const existing = { properties: 0, units: 0, listings: 0 };
  const count = (kind, wasThere) => {
    (wasThere ? existing : created)[kind] += 1;
  };

  for (const { units, ...propertyData } of DEMO_PROPERTIES) {
    // One transaction per property: it is added with its units and listings, or not at all.
    await prisma.$transaction(async (tx) => {
      let property = await tx.property.findFirst({
        where: { ownerId: landlord.id, name: propertyData.name },
      });
      count('properties', Boolean(property));
      property ??= await tx.property.create({ data: { ...propertyData, ownerId: landlord.id } });

      for (const { listing, ...unitData } of units) {
        let unit = await tx.unit.findUnique({
          where: { propertyId_label: { propertyId: property.id, label: unitData.label } },
        });
        count('units', Boolean(unit));
        unit ??= await tx.unit.create({ data: { ...unitData, propertyId: property.id } });

        // ANY listing counts, whatever its status: an archived or rejected demo
        // listing is someone's decision, and the script doesn't undo it.
        const hasListing = (await tx.listing.count({ where: { unitId: unit.id } })) > 0;
        count('listings', hasListing);
        if (!hasListing) {
          await createApprovedListing(tx, {
            unitId: unit.id,
            listing,
            landlordId: landlord.id,
            adminId: admin.id,
            now,
          });
        }
      }
    });
  }
  return { status: 'ok', created, existing };
}

// Run only when executed directly (`node scripts/seed-demo.js`), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { prisma } = await import('../src/db/prisma.js');
  try {
    const result = await seedDemo(prisma, { password: process.env.DEMO_LANDLORD_PASSWORD });
    if (result.status === 'ok') {
      const { created: c, existing: e } = result;
      console.log(
        `seed:demo: added ${c.properties} properties, ${c.units} units, ${c.listings} listings ` +
          `(already there: ${e.properties}, ${e.units}, ${e.listings}).`,
      );
    } else if (result.status === 'needs-admin') {
      console.error('seed:demo: create an admin first (npm run seed:admin). Nothing changed.');
    } else {
      console.error(
        `seed:demo: ${DEMO_LANDLORD_EMAIL} belongs to a non-landlord. Nothing changed.`,
      );
    }
    process.exitCode = result.status === 'ok' ? 0 : 1;
  } catch (err) {
    console.error('seed:demo failed:', err.issues ?? err.message); // never prints the password
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
