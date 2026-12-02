/**
 * HTTP handlers for floor plan images (roadmap A4 part 2). Thin: read `req.valid`,
 * call floorPlanImage.service.js with the app's file store, then answer.
 * The upload form is sent by /js/upload-form.js, so `create` answers with JSON.
 */
import * as images from '../services/floorPlanImage.service.js';
import { wantsJson } from '../utils/request.js';

const store = (req) => req.app.locals.storage;
const editPage = (id) => `/floor-plans/${id}/edit`;

/** Runs BEFORE the upload is read, so a request that will be refused never buffers 5 MB. */
export async function checkCanSet(req, res, next) {
  await images.assertCanSetImage(req.user, store(req), req.valid.id);
  next();
}

/** POST /floor-plans/:id/image (sets or replaces the image) */
export async function create(req, res) {
  const { id } = req.valid;
  const { imageUrl } = await images.setFloorPlanImage(req.user, store(req), id, req.file);
  res.status(201).json({ imageUrl, location: editPage(id) });
}

/** POST /floor-plans/:id/image/delete */
export async function remove(req, res) {
  const { id } = req.valid;
  await images.removeFloorPlanImage(req.user, store(req), id);
  if (wantsJson(req)) return res.json({ removed: true });
  res.redirect(editPage(id));
}

/**
 * GET /floor-plans/:id/image: the image itself, for anyone who may see it.
 * `no-cache`: the address stays the same when the image is replaced or removed, so
 * the browser must check with us every time instead of showing an old copy.
 * (Photos can be cached for an hour: each new photo gets a new address.)
 */
export async function show(req, res) {
  const { buffer, contentType } = await images.readFloorPlanImage(
    req.user,
    store(req),
    req.valid.id,
  );
  res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-cache' });
  res.send(buffer);
}
