/**
 * zod schemas for listings (roadmap A3). The "is this move allowed now?" rules
 * are not here (see listing.workflow.js); this only checks the shape of input.
 */
import { z } from 'zod';
import { parseDollarsToCents } from '../utils/money.js';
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

/** The "remove from saved" form says which page it is on, so the browser can return there. */
export const unsaveBody = z.object({ from: z.enum(['listing', 'saved']).optional() });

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

// --- browsing (A5) -------------------------------------------------------------

export const MAX_MILES = 50;
/** The most people a unit can fit (same as a unit's beds and a roommate group). */
export const MAX_BEDS = 16;

/** An empty box in the filter form arrives as "": that means "no filter". */
const blankToUndefined = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

/** Dollars typed by a person ("1200", "$1,200.50") → integer cents, with the money parser's messages. */
const dollars = z.string().transform((value, ctx) => {
  const result = parseDollarsToCents(value);
  if (result.error) {
    ctx.addIssue({ code: 'custom', message: result.error });
    return z.NEVER;
  }
  return result.cents;
});

/**
 * The filters on the list of listings and on the map (all optional):
 *   maxRent   the most ONE person would pay per month, in dollars → `maxRentCents`
 *   maxMiles  straight-line distance from SCU, 0.1 to 50
 *   minBeds   how many people the place must fit, 1 to 16
 */
export const browseQuery = z
  .object({
    maxRent: z.preprocess(blankToUndefined, dollars.optional()),
    maxMiles: z.preprocess(
      blankToUndefined,
      z.coerce
        .number({ error: 'Distance must be a number.' })
        .min(0.1, { error: 'Distance must be at least 0.1 miles.' })
        .max(MAX_MILES, { error: `Distance must be at most ${MAX_MILES} miles.` })
        .optional(),
    ),
    minBeds: z.preprocess(
      blankToUndefined,
      z.coerce
        .number({ error: 'People must be a number.' })
        .int({ error: 'People must be a whole number.' })
        .min(1, { error: 'People must be at least 1.' })
        .max(MAX_BEDS, { error: `People must be at most ${MAX_BEDS}.` })
        .optional(),
    ),
  })
  .transform(({ maxRent, ...rest }) => ({ ...rest, maxRentCents: maxRent }));
