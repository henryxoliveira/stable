/**
 * Listing approval workflow RULES (roadmap A3).
 *
 * PURE: no database, no Express, no clock, so every rule can be unit-tested.
 * listing.service.js must ask canTransition() before changing a listing's status.
 *
 * The states and moves match the "A. Listing approval" diagram in README.md
 * exactly (a test reads the diagram and compares it with TRANSITIONS).
 */

/** Listing statuses. UPPERCASE to match the other database enums. */
export const STATES = Object.freeze({
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  CHANGES_REQUESTED: 'CHANGES_REQUESTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  ARCHIVED: 'ARCHIVED',
});

/** Friendly text for pages, e.g. SUBMITTED → "Waiting for review". */
export const STATE_LABELS = Object.freeze({
  DRAFT: 'Draft',
  SUBMITTED: 'Waiting for review',
  CHANGES_REQUESTED: 'Changes requested',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  ARCHIVED: 'Archived',
});

/** Once a listing reaches one of these, nothing can change it. */
export const FINAL_STATES = Object.freeze([STATES.REJECTED, STATES.ARCHIVED]);

/** The landlord may change the listing's text only in these states. */
export const EDITABLE_STATES = Object.freeze([STATES.DRAFT, STATES.CHANGES_REQUESTED]);

/**
 * "Live" listings: not finished yet. A unit can have only ONE live listing at a
 * time (the database enforces this too, with a partial unique index).
 */
export const LIVE_STATES = Object.freeze([
  STATES.DRAFT,
  STATES.SUBMITTED,
  STATES.CHANGES_REQUESTED,
  STATES.APPROVED,
]);

/** Who is acting. The service decides which one the logged-in user is. */
export const ACTORS = Object.freeze({
  OWNER: 'OWNER', // the landlord who owns the listing's unit
  ADMIN: 'ADMIN', // a Stable admin
});

const ACTOR_LABELS = { OWNER: 'the landlord', ADMIN: 'a Stable admin' };

const S = STATES;
const A = ACTORS;

/**
 * Every allowed move. `from: null` means "no listing yet" (creating a draft).
 * Archiving is the one move two different actors may make, so it is listed twice.
 */
export const TRANSITIONS = Object.freeze(
  [
    { from: null, to: S.DRAFT, actor: A.OWNER, action: 'create' },
    { from: S.DRAFT, to: S.SUBMITTED, actor: A.OWNER, action: 'submit' },
    { from: S.CHANGES_REQUESTED, to: S.SUBMITTED, actor: A.OWNER, action: 'submit' },
    {
      from: S.SUBMITTED,
      to: S.CHANGES_REQUESTED,
      actor: A.ADMIN,
      action: 'request changes',
      commentRequired: true,
    },
    { from: S.SUBMITTED, to: S.APPROVED, actor: A.ADMIN, action: 'approve' },
    { from: S.SUBMITTED, to: S.REJECTED, actor: A.ADMIN, action: 'reject' },
    { from: S.APPROVED, to: S.ARCHIVED, actor: A.OWNER, action: 'archive' },
    { from: S.APPROVED, to: S.ARCHIVED, actor: A.ADMIN, action: 'archive' },
  ].map(Object.freeze),
);

/**
 * Each action as a full phrase for messages ("Only a Stable admin can approve a listing.").
 * `action` stays short because code and pages use it as an identifier.
 */
const ACTION_PHRASES = Object.freeze({
  create: 'create a listing',
  submit: 'submit a listing for review',
  'request changes': 'request changes',
  approve: 'approve a listing',
  reject: 'reject a listing',
  archive: 'archive a listing',
});

/** Readable name for a state in messages ("no listing yet" for null). */
const describe = (state) => (state === null ? 'no listing yet' : STATE_LABELS[state]);

const refuse = (code, reason) => ({ allowed: false, code, reason });

export function isFinal(state) {
  return FINAL_STATES.includes(state);
}

/** May the landlord change the listing's text while it is in `state`? */
export function canEdit(state) {
  return EDITABLE_STATES.includes(state);
}

/**
 * May `actor` move a listing from `from` to `to`?
 *
 * Returns `{ allowed: true, action }`, or `{ allowed: false, code, reason }` with a
 * plain-English reason. Codes, checked in this order:
 *   UNKNOWN_STATE / UNKNOWN_ACTOR   a programming mistake
 *   FINAL_STATE                     the listing is finished (rejected or archived)
 *   ILLEGAL_TRANSITION              no such move in the workflow
 *   WRONG_ACTOR                     the move exists, but someone else must make it
 *   COMMENT_REQUIRED                "request changes" without a comment
 * The service maps WRONG_ACTOR to 403, COMMENT_REQUIRED to 400, and the rest to 409.
 *
 * @param {string|null} from  current status, or null when creating
 * @param {string} to
 * @param {string} actor  one of ACTORS
 * @param {{ comment?: string|null }} [context]  the comment typed with the move
 */
export function canTransition(from, to, actor, context) {
  // Object.hasOwn, not `in`: `in` would also accept inherited names like "toString".
  if ((from !== null && !Object.hasOwn(STATES, from)) || !Object.hasOwn(STATES, to)) {
    return refuse('UNKNOWN_STATE', `Unknown listing status: ${from} → ${to}.`);
  }
  if (!Object.hasOwn(ACTORS, actor)) return refuse('UNKNOWN_ACTOR', `Unknown actor: ${actor}.`);

  if (isFinal(from)) {
    return refuse(
      'FINAL_STATE',
      `This listing is ${STATE_LABELS[from].toLowerCase()}, so it can't change any more.`,
    );
  }

  const moves = TRANSITIONS.filter((t) => t.from === from && t.to === to);
  if (moves.length === 0) {
    return refuse(
      'ILLEGAL_TRANSITION',
      `A listing can't go from "${describe(from)}" to "${describe(to)}".`,
    );
  }
  const move = moves.find((t) => t.actor === actor);
  if (!move) {
    const who = moves.map((t) => ACTOR_LABELS[t.actor]).join(' or ');
    return refuse('WRONG_ACTOR', `Only ${who} can ${ACTION_PHRASES[moves[0].action]}.`);
  }

  if (move.commentRequired && !String(context?.comment ?? '').trim()) {
    return refuse('COMMENT_REQUIRED', 'Tell the landlord what to change.');
  }
  return { allowed: true, action: move.action };
}

/**
 * The moves `actor` could make from `from`. Pages use this to decide which
 * buttons to show, and whether a button's form needs a comment box.
 * @returns {{ to: string, action: string, commentRequired: boolean }[]}
 */
export function allowedMoves(from, actor) {
  return TRANSITIONS.filter((t) => t.from === from && t.actor === actor).map(
    ({ to, action, commentRequired }) => ({
      to,
      action,
      commentRequired: Boolean(commentRequired),
    }),
  );
}
