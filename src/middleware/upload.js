/**
 * File uploads. Every upload is kept in MEMORY only (never written to the
 * server's disk), is at most 5 MB, and is one file per request. What kind of file
 * it is gets decided from its first bytes (src/utils/fileType.js); the file name
 * and the browser's content type are not trusted.
 *
 *   - Lease PDFs (AI lease summary): receiveLeaseUpload, then requirePdf.
 *   - Images (listing photos): receiveImageUpload(field). The image check itself is
 *     in the service that saves the file, next to its other rules.
 *
 * Multer's own errors (too large, unexpected field) become plain-English HttpErrors.
 */
import multer from 'multer';
import { badRequest, HttpError } from '../utils/httpError.js';
import { detectPdf } from '../utils/fileType.js';

export const MAX_LEASE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Middleware that parses a multipart upload into req.file (a Buffer in memory).
 * @param {{ field: string, maxBytes: number, noun: string }} options
 *   `field` is the form field holding the file; `noun` is the word used in the
 *   messages ("PDF", "image").
 */
function receiveOneFile({ field, maxBytes, noun }) {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 5 },
  }).single(field);

  return (req, res, next) => {
    parse(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return next(
          new HttpError(413, 'FILE_TOO_LARGE', `That file is over 5 MB. Upload a smaller ${noun}.`),
        );
      }
      if (err instanceof multer.MulterError) {
        return next(badRequest(`Upload one ${noun} file using the form.`));
      }
      return next(err);
    });
  };
}

/** Parse a lease upload (form field "lease") into req.file. */
export const receiveLeaseUpload = receiveOneFile({
  field: 'lease',
  maxBytes: MAX_LEASE_BYTES,
  noun: 'PDF',
});

/**
 * Parse an image upload into req.file.
 * @param {string} field  the form field holding the file, e.g. "photo"
 */
export const receiveImageUpload = (field) =>
  receiveOneFile({ field, maxBytes: MAX_IMAGE_BYTES, noun: 'image' });

/** True when the bytes start with the PDF signature "%PDF-". */
export const looksLikePdf = detectPdf;

/**
 * Require exactly one real PDF. Passing marks the request as counted for the per-user
 * AI limit (see createLeaseSummaryLimiter); refused files are un-counted.
 */
export function requirePdf(req, res, next) {
  if (!req.file) return next(badRequest('Choose a PDF file to upload.'));
  if (!looksLikePdf(req.file.buffer)) {
    return next(badRequest("That file isn't a PDF. Upload your lease as a PDF."));
  }
  req.leaseCounted = true;
  next();
}
