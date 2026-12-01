/**
 * Saved listings (roadmap A6): a student's own short list of listings to come back to.
 *
 * Saving is a bookmark, not a permission:
 *   - A student can only save a listing they may see right now (visibleTo() in
 *     listing.service.js); anything else is a 404, the same as opening it.
 *   - The Saved page applies that same filter every time it is read. A saved
 *     listing that was archived, or whose landlord was suspended, drops out of
 *     the list (the bookmark row is kept, so it comes back if the listing does).
 *   - Every query is filtered by the student's own id, so nobody sees or changes
 *     anyone else's saved listings.
 */
import { prisma } from '../db/prisma.js';
import { notFound } from '../utils/httpError.js';
import { listByIdsForViewer, visibleTo } from './listing.service.js';

/**
 * Save a listing. Saving one that is already saved changes nothing (also when two
 * requests arrive at the same moment: the primary key allows one row).
 */
export async function save(user, listingId) {
  const listing = await prisma.listing.findFirst({
    where: { id: listingId, ...visibleTo(user) },
    select: { id: true },
  });
  if (!listing) throw notFound();
  await prisma.savedListing.createMany({
    data: [{ userId: user.id, listingId }],
    skipDuplicates: true, // INSERT … ON CONFLICT DO NOTHING
  });
}

/**
 * Remove a listing from the student's saved list. Removing one that isn't saved
 * (or that they can no longer see) changes nothing and says nothing about it.
 */
export async function unsave(user, listingId) {
  await prisma.savedListing.deleteMany({ where: { userId: user.id, listingId } });
}

/** The ids of everything this student has saved (for "Saved" marks on other pages). */
export async function savedIds(user) {
  const rows = await prisma.savedListing.findMany({
    where: { userId: user.id },
    select: { listingId: true },
  });
  return new Set(rows.map((row) => row.listingId));
}

/** The student's saved listings that they may still see, newest save first. */
export async function listSaved(user) {
  const rows = await prisma.savedListing.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: 'desc' }, { listingId: 'asc' }],
    select: { listingId: true },
  });
  return listByIdsForViewer(
    user,
    rows.map((row) => row.listingId),
  );
}
