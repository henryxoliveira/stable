/**
 * zod schemas for listings (roadmap A3). The "is this move allowed now?" rules
 * are not here (see listing.workflow.js); this only checks the shape of input.
 */
import { z } from 'zod';
import { isRealIsoDate } from '../utils/time.js';

export const MAX_TITLE = 80;
export const MAX_DESCRIPTION = 2000;
/** Same range as a cost estimate's lease length. */
export const MAX_LEASE_MONTHS = 24;
export const MAX_COMMENT = 500;

const text = (label, max) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, { error: `${label} is required.` })
    .max(max, { error: `${label} must be ${max} characters or fewer.` });

/**
 * Browsers send each line break in a <textarea> as "\r\n" but count it as ONE
 * character for `maxlength`. So line breaks are turned into "\n" before the
 * length is checked, and that is what gets saved.
 */
const plainLineBreaks = (value) =>
  typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : value;
const longText = (label, max) => z.preprocess(plainLineBreaks, text(label, max));

const DATE_MISSING = 'Choose the first day the unit is available.';
const DATE_MESSAGE = 'Enter a real date, like 2027-09-01.';

/** "2027-09-01" → a Date at midnight UTC, which Prisma stores in the DATE column as that day. */
const calendarDate = z
  .string({ error: DATE_MISSING })
  .trim()
  .min(1, { error: DATE_MISSING })
  .refine((value) => isRealIsoDate(value) && value >= '2000-01-01' && value <= '2100-12-31', {
    error: DATE_MESSAGE,
  })
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

const leaseMonths = z.coerce
  .number({ error: 'Lease length must be a number.' })
  .int({ error: 'Lease length must be a whole number.' })
  .min(1, { error: 'Lease length must be at least 1.' })
  .max(MAX_LEASE_MONTHS, { error: `Lease length must be at most ${MAX_LEASE_MONTHS}.` });

/** The create and edit forms. Rent, beds, and the address come from the unit, not from here. */
export const listingSchema = z.object({
  title: text('Title', MAX_TITLE),
  description: longText('Description', MAX_DESCRIPTION),
  availableFrom: calendarDate,
  leaseMonths,
});

export const listingIdParams = z.object({ id: z.uuid({ error: 'Invalid id.' }) });

/** One photo of one listing: /listings/:id/photos/:photoId */
export const photoIdParams = z.object({
  id: z.uuid({ error: 'Invalid id.' }),
  photoId: z.uuid({ error: 'Invalid id.' }),
});

/** A typed comment: "" / spaces → undefined ("no comment"), and plain line breaks. */
const cleanComment = (v) =>
  typeof v === 'string' && v.trim() === '' ? undefined : plainLineBreaks(v);
const TOO_LONG = `Keep the comment to ${MAX_COMMENT} characters or fewer.`;
/** The same sentence listing.workflow.js uses, so the message is identical either way. */
const COMMENT_REQUIRED = 'Tell the landlord what to change.';

const optionalComment = z.preprocess(
  cleanComment,
  z.string().trim().max(MAX_COMMENT, { error: TOO_LONG }).optional(),
);
const requiredComment = z.preprocess(
  cleanComment,
  z
    .string({ error: COMMENT_REQUIRED })
    .trim()
    .min(1, { error: COMMENT_REQUIRED })
    .max(MAX_COMMENT, { error: TOO_LONG }),
);

/** Which body each move takes. Only "request changes" needs a comment. */
export const MOVE_BODIES = {
  submit: z.object({}),
  archive: z.object({ comment: optionalComment }),
  approve: z.object({ comment: optionalComment }),
  'request-changes': z.object({ comment: requiredComment }),
  reject: z.object({ comment: optionalComment }),
};
