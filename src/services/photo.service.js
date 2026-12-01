/**
 * Listing photos (roadmap A4). A photo has two parts: the file, in the storage
 * bucket (storage.service.js), and a `listing_photos` row that says which listing
 * it belongs to, what type it is, and where the file is.
 *
 * Who can do what:
 *   - Add or remove: only the landlord who owns the listing, and only while the
 *     listing can be edited (a draft, or returned for changes). Once it is
 *     submitted the photos are frozen like the text, so an admin reviews exactly
 *     what students will see.
 *   - See: anyone who may see the listing (visibleTo() in listing.service.js, so
 *     the filter is in the query). For everyone else the photo is a 404, the same
 *     as the listing. Files are only ever sent through the app, after this check;
 *     the bucket itself is private.
 *
 * What is accepted: one JPEG, PNG, or WebP of at most 5 MB (decided from the
 * file's first bytes), and at most MAX_PHOTOS_PER_LISTING per listing.
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '../db/prisma.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../utils/httpError.js';
import { assertOwnership } from '../middleware/authorize.js';
import { detectImageType } from '../utils/fileType.js';
import { photoUrl, visibleTo } from './listing.service.js';
import { STATE_LABELS, canEdit } from './listing.workflow.js';

export const MAX_PHOTOS_PER_LISTING = 8;

const uploadsDisabled = () =>
  new HttpError(503, 'UPLOADS_DISABLED', 'Photo uploads are turned off on this server.');
const notEditable = (status) =>
  conflict(
    `This listing is ${STATE_LABELS[status].toLowerCase()}, so its photos can't be changed.`,
    'LISTING_NOT_EDITABLE',
  );
const tooMany = () =>
  conflict(`A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos.`, 'TOO_MANY_PHOTOS');

/**
 * Check that `user` may change this listing's photos right now, and return how
 * many it has. 404 if they can't see the listing (another landlord's, or
 * missing), 403 if they can see it but don't own it (an admin), 409 if it is
 * no longer editable.
 * @param {object} db  prisma, or a transaction client
 */
async function loadForPhotoChange(db, user, listingId) {
  const listing = await db.listing.findUnique({
    where: { id: listingId },
    select: {
      status: true,
      unit: { select: { property: { select: { ownerId: true } } } },
      _count: { select: { photos: true } },
    },
  });
  assertOwnership(user, listing?.unit.property);
  if (listing.unit.property.ownerId !== user.id) {
    throw forbidden('Only the landlord who owns this listing can change its photos.');
  }
  if (!canEdit(listing.status)) throw notEditable(listing.status);
  return { photoCount: listing._count.photos };
}

/**
 * Checks that don't need the file, run BEFORE the upload is read into memory:
 * uploads are on, the listing is the user's and editable, and there is room for
 * one more photo. (addPhoto() checks again once it holds the lock.)
 * @param {import('./storage.service.js').FileStore | null} storage
 */
export async function assertCanAddPhoto(user, storage, listingId) {
  if (!storage) throw uploadsDisabled();
  const { photoCount } = await loadForPhotoChange(prisma, user, listingId);
  if (photoCount >= MAX_PHOTOS_PER_LISTING) throw tooMany();
}

/**
 * Save an uploaded photo: the file first, then its row.
 *
 * The row is written in a transaction that locks the listing row, so two uploads
 * at the same moment can't both take the last free place, and a listing that was
 * submitted a moment ago can't gain a photo. If the row can't be written, the
 * file that was just stored is removed again, so nothing is left behind.
 * @param {object} user
 * @param {import('./storage.service.js').FileStore | null} storage
 * @param {string} listingId
 * @param {{ buffer: Buffer } | undefined} file  from multer (memory)
 * @returns {Promise<{ id: string, url: string }>}
 */
export async function addPhoto(user, storage, listingId, file) {
  if (!storage) throw uploadsDisabled();
  if (!file) throw badRequest('Choose a photo to upload.');
  const contentType = detectImageType(file.buffer);
  if (!contentType) throw badRequest("That file isn't a JPEG, PNG, or WebP image.");

  const id = randomUUID();
  const storageKey = `listings/${listingId}/${id}`; // our own ids, never the uploaded file name
  await storage.save(storageKey, file.buffer, contentType);

  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM listings WHERE id = ${listingId}::uuid FOR UPDATE`;
      const { photoCount } = await loadForPhotoChange(tx, user, listingId);
      if (photoCount >= MAX_PHOTOS_PER_LISTING) throw tooMany();
      const last = await tx.listingPhoto.findFirst({
        where: { listingId },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      await tx.listingPhoto.create({
        data: {
          id,
          listingId,
          storageKey,
          contentType,
          byteSize: file.buffer.length,
          position: last ? last.position + 1 : 0,
        },
      });
    });
  } catch (err) {
    await storage.remove(storageKey);
    throw err;
  }
  return { id, url: photoUrl(listingId, id) };
}

/**
 * Remove a photo: its row first (under the same listing lock as addPhoto), then
 * its file. If removing the file fails, the photo is still gone for everyone
 * (there is no row pointing at it) and the error is logged for cleanup.
 */
export async function removePhoto(user, storage, listingId, photoId) {
  const storageKey = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM listings WHERE id = ${listingId}::uuid FOR UPDATE`;
    await loadForPhotoChange(tx, user, listingId);
    const photo = await tx.listingPhoto.findFirst({
      where: { id: photoId, listingId },
      select: { storageKey: true },
    });
    if (!photo) throw notFound();
    await tx.listingPhoto.delete({ where: { id: photoId } });
    return photo.storageKey;
  });
  try {
    await storage?.remove(storageKey);
  } catch (err) {
    console.error(`Could not remove the stored file ${storageKey}:`, err.message);
  }
}

/**
 * The bytes of one photo, for anyone who may see its listing. The `listing`
 * filter is the same one the listing pages use, so a photo of a draft, an
 * archived listing, or a suspended landlord's listing is a 404 for students.
 * @returns {Promise<{ buffer: Buffer, contentType: string }>}
 */
export async function readPhoto(user, storage, listingId, photoId) {
  const photo = await prisma.listingPhoto.findFirst({
    where: { id: photoId, listingId, listing: visibleTo(user) },
    select: { storageKey: true, contentType: true },
  });
  if (!photo || !storage) throw notFound();
  const buffer = await storage.read(photo.storageKey);
  if (!buffer) throw notFound(); // the row exists but the file is gone
  return { buffer, contentType: photo.contentType };
}
