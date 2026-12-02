/**
 * Where uploaded files live (roadmap A4). The rest of the app only knows this
 * small interface, so the real store can be swapped for a fake:
 *
 *   save(key, buffer, contentType)   store the bytes under `key`
 *   read(key)                        the bytes, or null if there is no such file
 *   remove(key)                      delete it (no error if it is already gone)
 *
 * Two stores:
 *   - Google Cloud Storage (production): a PRIVATE bucket. Files are never public
 *     and never linked to directly: the app reads a file and sends it only after
 *     checking that the person may see it (see photo.service.js).
 *   - In memory (tests and local development): nothing is written to disk, and
 *     files disappear when the server restarts.
 *
 * Files are never stored on the server's own disk: Cloud Run's disk is temporary,
 * so they would vanish on the next deploy.
 */
import { Storage } from '@google-cloud/storage';
import { config } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

/**
 * @typedef {object} FileStore
 * @property {(key: string, buffer: Buffer, contentType: string) => Promise<void>} save
 * @property {(key: string) => Promise<Buffer | null>} read
 * @property {(key: string) => Promise<void>} remove
 */

/**
 * A store that keeps files in memory. Also has `size` and `clear()`, used by tests.
 * @returns {FileStore & { size: number, clear: () => void }}
 */
export function createMemoryStorage() {
  const files = new Map();
  return {
    async save(key, buffer) {
      files.set(key, Buffer.from(buffer));
    },
    async read(key) {
      return files.get(key) ?? null;
    },
    async remove(key) {
      files.delete(key);
    },
    get size() {
      return files.size;
    },
    clear: () => files.clear(),
  };
}

/**
 * A store backed by one Google Cloud Storage bucket. On Cloud Run the client
 * signs in as the service's own account, so there is no key file to manage.
 * @param {string} bucketName
 * @param {{ bucket: Function }} [client]  tests pass a fake
 * @returns {FileStore}
 */
export function createGcsStorage(bucketName, client = new Storage()) {
  const bucket = client.bucket(bucketName);
  return {
    async save(key, buffer, contentType) {
      // resumable: false = one request, which is right for small files.
      await bucket.file(key).save(buffer, { contentType, resumable: false });
    },
    async read(key) {
      try {
        const [buffer] = await bucket.file(key).download();
        return buffer;
      } catch (err) {
        if (err.code === 404) return null;
        throw err;
      }
    },
    async remove(key) {
      await bucket.file(key).delete({ ignoreNotFound: true });
    },
  };
}

/**
 * The store the app uses when createApp() isn't given one:
 *   - GCS_BUCKET set (and not a test run) → that bucket
 *   - otherwise, in development and tests → memory
 *   - otherwise (production with no bucket) → null, which turns uploads off
 *     (503) rather than pretending to save files that would be lost.
 * @returns {FileStore | null}
 */
export function createDefaultStorage() {
  if (config.GCS_BUCKET && !config.isTest) return createGcsStorage(config.GCS_BUCKET);
  if (config.isProduction) return null;
  return createMemoryStorage();
}

/**
 * The error for a server with no file store (503).
 * @param {string} what  what is turned off, e.g. "Photo uploads"
 */
export const uploadsDisabled = (what) =>
  new HttpError(503, 'UPLOADS_DISABLED', `${what} are turned off on this server.`);

/** Remove a stored file that nothing points to any more. A failure is logged, not thrown. */
export async function removeQuietly(storage, key) {
  try {
    await storage?.remove(key);
  } catch (err) {
    console.error(`Could not remove the stored file ${key}:`, err.message);
  }
}
