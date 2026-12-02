/**
 * Floor plan images (roadmap A4 part 2): at most one image per floor plan. The
 * file is in the storage bucket (storage.service.js); the floor plan's row keeps
 * where it is (`image_key`) and what type it was found to be (`image_type`).
 *
 * Who can do what:
 *   - Set, replace, or remove: only the landlord who owns the floor plan's property
 *     (404 for another landlord, 403 for an admin), the same rule as editing it.
 *   - See: the owner and admins always. A student only when the unit has a listing
 *     they may see (APPROVED, landlord ACTIVE), filtered in the query; otherwise 404.
 *
 * What is accepted: one JPEG, PNG, or WebP of at most 5 MB, decided from the
 * file's first bytes. Replacing an image removes the old file.
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '../db/prisma.js';
import { requireImage } from '../utils/fileType.js';
import { notFound } from '../utils/httpError.js';
import { floorPlanImageUrl, visibleTo } from './listing.service.js';
import { getFloorPlanForEdit } from './property.service.js';
import { removeQuietly, uploadsDisabled } from './storage.service.js';

const imagesDisabled = () => uploadsDisabled('Image uploads');

/**
 * Point the floor plan at `imageKey` (or at nothing) and return the key it had
 * before. The row is locked first, so two requests at the same moment each see
 * the other's result and no stored file is left with nothing pointing to it.
 * @param {string | null} imageKey
 * @param {string | null} imageType
 * @returns {Promise<string | null>}  the previous key
 */
function swapImage(id, imageKey, imageType) {
  return prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw`
      SELECT image_key AS "imageKey" FROM floor_plans WHERE id = ${id}::uuid FOR UPDATE`;
    await tx.floorPlan.update({ where: { id }, data: { imageKey, imageType } });
    return row?.imageKey ?? null;
  });
}

/**
 * Checks that don't need the file, run BEFORE the upload is read into memory:
 * uploads are on, and the floor plan is this landlord's.
 * @param {import('./storage.service.js').FileStore | null} storage
 */
export async function assertCanSetImage(user, storage, id) {
  if (!storage) throw imagesDisabled();
  await getFloorPlanForEdit(user, id);
}

/**
 * Save an uploaded image as the floor plan's image: the new file first, then the
 * row, then the old file (if any) is removed. If the row can't be written, the
 * new file is removed again.
 * @param {{ buffer: Buffer } | undefined} file  from multer (memory)
 * @returns {Promise<{ imageUrl: string }>}
 */
export async function setFloorPlanImage(user, storage, id, file) {
  if (!storage) throw imagesDisabled();
  const contentType = requireImage(file, 'Choose an image to upload.');
  await getFloorPlanForEdit(user, id); // 404 / 403

  const imageKey = `floor-plans/${id}/${randomUUID()}`; // our own ids, never the file name
  await storage.save(imageKey, file.buffer, contentType);
  let previousKey;
  try {
    previousKey = await swapImage(id, imageKey, contentType);
  } catch (err) {
    await storage.remove(imageKey);
    throw err;
  }
  if (previousKey) await removeQuietly(storage, previousKey);
  return { imageUrl: floorPlanImageUrl(id) };
}

/** Remove the floor plan's image (404 if it has none): the row first, then the file. */
export async function removeFloorPlanImage(user, storage, id) {
  const plan = await getFloorPlanForEdit(user, id);
  if (!plan.imageKey) throw notFound();
  const previousKey = await swapImage(id, null, null);
  if (previousKey) await removeQuietly(storage, previousKey);
}

/**
 * The bytes of a floor plan's image, for anyone who may see it. The access rule
 * is part of the query, so a row the person may not see is never loaded.
 * @returns {Promise<{ buffer: Buffer, contentType: string }>}
 */
export async function readFloorPlanImage(user, storage, id) {
  const access = {
    ADMIN: {},
    LANDLORD: { unit: { property: { ownerId: user.id } } },
    // A student: only through a listing they may see (see visibleTo()).
    STUDENT: { unit: { listings: { some: visibleTo(user) } } },
  }[user.role];
  const plan = await prisma.floorPlan.findFirst({
    where: { id, imageKey: { not: null }, ...access },
    select: { imageKey: true, imageType: true },
  });
  if (!plan || !storage) throw notFound();
  const buffer = await storage.read(plan.imageKey);
  if (!buffer) throw notFound(); // the row exists but the file is gone
  return { buffer, contentType: plan.imageType };
}
