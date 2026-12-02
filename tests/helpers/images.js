/**
 * Tiny files for upload tests. The app decides a file's type from its first bytes
 * (never the file name), so each buffer starts with the real signature of its format.
 */

/** A complete 1×1 PNG. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Starts like a JPEG (FF D8 FF). */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);

/** Starts like a WebP: "RIFF", four size bytes, then "WEBP". */
export const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0, 0, 0]),
  Buffer.from('WEBPVP8 '),
  Buffer.alloc(24),
]);

/** A web page pretending to be a photo: the name says .jpg, the bytes say HTML. */
export const HTML_NAMED_JPG = Buffer.from('<html><script>alert(1)</script></html>');

/** An SVG (text that can carry scripts), which is never accepted as a photo. */
export const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);

/** A real PNG signature followed by padding up to `bytes` in total. */
export const pngOfSize = (bytes) => Buffer.concat([PNG, Buffer.alloc(bytes - PNG.length)]);
