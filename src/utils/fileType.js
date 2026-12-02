/**
 * What kind of file is this? Decided from the file's first bytes (its "magic
 * number"), never from the file name or the content type the browser sent,
 * because both of those are chosen by whoever uploads the file.
 *
 * Only formats a browser shows as a plain picture are accepted as images. SVG is
 * deliberately not one of them: it is text that can carry scripts.
 */
import { badRequest } from './httpError.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const PDF_SIGNATURE = Buffer.from('%PDF-');

const startsWith = (buffer, signature) =>
  buffer.length >= signature.length && buffer.subarray(0, signature.length).equals(signature);

/**
 * @param {Buffer} buffer  the uploaded bytes
 * @returns {'image/jpeg' | 'image/png' | 'image/webp' | null}  null when it isn't one of the three
 */
export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (startsWith(buffer, PNG_SIGNATURE)) return 'image/png';
  if (startsWith(buffer, JPEG_SIGNATURE)) return 'image/jpeg';
  // WebP: "RIFF", four bytes of size, then "WEBP". (Other RIFF files, like WAV audio, differ here.)
  const isWebp =
    buffer.length >= 12 &&
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP';
  return isWebp ? 'image/webp' : null;
}

/** True when the bytes start with the PDF signature "%PDF-". */
export function detectPdf(buffer) {
  return Buffer.isBuffer(buffer) && startsWith(buffer, PDF_SIGNATURE);
}

/**
 * The image type of an uploaded file, or a 400 the person can act on.
 * @param {{ buffer: Buffer } | undefined} file  from multer (memory)
 * @param {string} missingMessage  shown when no file was sent, e.g. "Choose a photo to upload."
 * @returns {'image/jpeg' | 'image/png' | 'image/webp'}
 */
export function requireImage(file, missingMessage) {
  if (!file) throw badRequest(missingMessage);
  const contentType = detectImageType(file.buffer);
  if (!contentType) throw badRequest("That file isn't a JPEG, PNG, or WebP image.");
  return contentType;
}
