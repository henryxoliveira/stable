/**
 * HTTP handlers for listing photos (roadmap A4). Thin: read `req.valid`, call
 * photo.service.js with the app's file store, then answer.
 *
 * The upload form is sent by /js/upload-form.js (multipart body, CSRF token in
 * the x-csrf-token header), so `create` always answers with JSON.
 */
import * as photos from '../services/photo.service.js';
import { wantsJson } from '../utils/request.js';

/** The file store given to createApp() (null when uploads are turned off). */
const store = (req) => req.app.locals.storage;

/**
 * Runs BEFORE the upload is read: a request that will be refused anyway (not the
 * owner, not editable, already full, uploads off) never gets up to 5 MB buffered.
 */
export async function checkCanAdd(req, res, next) {
  await photos.assertCanAddPhoto(req.user, store(req), req.valid.id);
  next();
}

/** POST /listings/:id/photos */
export async function create(req, res) {
  const photo = await photos.addPhoto(req.user, store(req), req.valid.id, req.file);
  res.status(201).json({ photo, location: `/listings/${req.valid.id}` });
}

/** POST /listings/:id/photos/:photoId/delete */
export async function remove(req, res) {
  const { id, photoId } = req.valid;
  await photos.removePhoto(req.user, store(req), id, photoId);
  if (wantsJson(req)) return res.json({ removed: photoId });
  res.redirect(`/listings/${id}`);
}

/**
 * GET /listings/:id/photos/:photoId: the image itself, for anyone who may see
 * the listing. The type comes from our own record (set from the file's bytes at
 * upload), and helmet's `nosniff` header stops browsers from guessing another one.
 * `private` keeps shared caches from storing a file that needs a login.
 */
export async function show(req, res) {
  const { id, photoId } = req.valid;
  const { buffer, contentType } = await photos.readPhoto(req.user, store(req), id, photoId);
  res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, max-age=3600' });
  res.send(buffer);
}
