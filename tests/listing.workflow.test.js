/**
 * Unit tests for the pure listing workflow rules (no database, no HTTP).
 * The list of allowed moves is checked against the README's Workflow A diagram,
 * so the code and the documentation can't drift apart.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ACTORS,
  EDITABLE_STATES,
  FINAL_STATES,
  LIVE_STATES,
  STATES,
  STATE_LABELS,
  TRANSITIONS,
  allowedMoves,
  canEdit,
  canTransition,
  isFinal,
} from '../src/services/listing.workflow.js';

const ALL_STATES = Object.values(STATES);
const ALL_ACTORS = Object.values(ACTORS);
const COMMENT = { comment: 'Please add the move-in date to the description.' };
const key = ({ from, to, actor }) => `${from} → ${to} by ${actor}`;

/**
 * Read the moves from the README's "A. Listing approval" mermaid diagram.
 * Labels start with who acts: "landlord …", "admin …", or "landlord or admin …".
 */
function movesFromReadme() {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const section = readme.slice(readme.indexOf('### A. Listing approval'));
  const diagram = section.slice(section.indexOf('```mermaid'), section.indexOf('```\n', 10));
  const actorsByLabel = {
    landlord: ['OWNER'],
    admin: ['ADMIN'],
    'landlord or admin': ['OWNER', 'ADMIN'],
  };

  const moves = [];
  for (const line of diagram.split('\n')) {
    const m =
      /^\s*(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)\s*(?::\s*(landlord or admin|landlord|admin)\b)?/.exec(
        line,
      );
    if (!m || m[2] === '[*]') continue; // skip "final → [*]" end markers
    for (const actor of actorsByLabel[m[3]] ?? [undefined]) {
      moves.push({
        from: m[1] === '[*]' ? null : m[1].toUpperCase(),
        to: m[2].toUpperCase(),
        actor,
      });
    }
  }
  return moves;
}

describe('TRANSITIONS match the README diagram', () => {
  it('has exactly the moves (and actors) drawn in Workflow A, no more and no fewer', () => {
    const readmeMoves = movesFromReadme();
    expect(readmeMoves.length).toBeGreaterThan(0); // the diagram was found and parsed
    expect(readmeMoves.every((m) => m.actor)).toBe(true); // every label names who acts
    expect(TRANSITIONS.map(key).sort()).toEqual(readmeMoves.map(key).sort());
  });

  it('lists each move once per actor, and every state has a friendly label', () => {
    const keys = TRANSITIONS.map(key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const state of ALL_STATES) expect(STATE_LABELS[state]).toEqual(expect.any(String));
    expect(STATE_LABELS.SUBMITTED).toBe('Waiting for review');
    expect(STATE_LABELS.CHANGES_REQUESTED).toBe('Changes requested');
  });

  it('uses UPPERCASE state values', () => {
    for (const state of ALL_STATES) expect(state).toBe(state.toUpperCase());
  });
});

describe('canTransition(): allowed moves', () => {
  it.each(TRANSITIONS.map((t) => [key(t), t]))('allows %s', (_, move) => {
    expect(canTransition(move.from, move.to, move.actor, COMMENT)).toEqual({
      allowed: true,
      action: move.action,
    });
  });

  it('a landlord submits a draft, and resubmits after changes were requested', () => {
    expect(canTransition('DRAFT', 'SUBMITTED', 'OWNER')).toEqual({
      allowed: true,
      action: 'submit',
    });
    expect(canTransition('CHANGES_REQUESTED', 'SUBMITTED', 'OWNER').allowed).toBe(true);
  });

  it('both the landlord and an admin can archive an approved listing', () => {
    expect(canTransition('APPROVED', 'ARCHIVED', 'OWNER').allowed).toBe(true);
    expect(canTransition('APPROVED', 'ARCHIVED', 'ADMIN').allowed).toBe(true);
  });
});

describe('canTransition(): the comment rule', () => {
  it.each([undefined, null, '', '   ', '\n\t'])(
    'returning a listing for changes without a comment (%j) is refused',
    (comment) => {
      const result = canTransition('SUBMITTED', 'CHANGES_REQUESTED', 'ADMIN', { comment });
      expect(result).toMatchObject({ allowed: false, code: 'COMMENT_REQUIRED' });
      expect(result.reason).toBe('Tell the landlord what to change.');
    },
  );

  it('with a comment it is allowed', () => {
    expect(canTransition('SUBMITTED', 'CHANGES_REQUESTED', 'ADMIN', COMMENT)).toEqual({
      allowed: true,
      action: 'request changes',
    });
  });

  it('approving, rejecting, submitting, and archiving need no comment', () => {
    expect(canTransition('SUBMITTED', 'APPROVED', 'ADMIN').allowed).toBe(true);
    expect(canTransition('SUBMITTED', 'REJECTED', 'ADMIN').allowed).toBe(true);
    expect(canTransition('DRAFT', 'SUBMITTED', 'OWNER').allowed).toBe(true);
    expect(canTransition('APPROVED', 'ARCHIVED', 'ADMIN').allowed).toBe(true);
  });

  it('only "request changes" is marked commentRequired in allowedMoves()', () => {
    const required = TRANSITIONS.filter((t) => t.commentRequired).map((t) => t.action);
    expect(required).toEqual(['request changes']);
  });
});

describe('canTransition(): illegal moves', () => {
  it.each([
    ['DRAFT', 'APPROVED'], // skipping the review
    ['DRAFT', 'ARCHIVED'],
    ['DRAFT', 'CHANGES_REQUESTED'],
    ['SUBMITTED', 'DRAFT'],
    ['SUBMITTED', 'ARCHIVED'],
    ['CHANGES_REQUESTED', 'APPROVED'], // must be resubmitted first
    ['CHANGES_REQUESTED', 'REJECTED'],
    ['APPROVED', 'SUBMITTED'],
    ['APPROVED', 'DRAFT'],
    ['APPROVED', 'REJECTED'],
    [null, 'SUBMITTED'],
    [null, 'APPROVED'],
    ['SUBMITTED', 'SUBMITTED'],
    ['APPROVED', 'APPROVED'],
  ])('refuses %s → %s for every actor', (from, to) => {
    for (const actor of ALL_ACTORS) {
      const result = canTransition(from, to, actor, COMMENT);
      expect(result, `${actor}`).toMatchObject({ allowed: false, code: 'ILLEGAL_TRANSITION' });
      expect(result.reason).toMatch(/can't go from/);
    }
  });

  it('refuses unknown states and actors (programming mistakes)', () => {
    expect(canTransition('PENDING', 'SUBMITTED', 'OWNER').code).toBe('UNKNOWN_STATE');
    expect(canTransition('DRAFT', 'submitted', 'OWNER').code).toBe('UNKNOWN_STATE');
    expect(canTransition('toString', 'SUBMITTED', 'OWNER').code).toBe('UNKNOWN_STATE');
    expect(canTransition(undefined, 'DRAFT', 'OWNER').code).toBe('UNKNOWN_STATE');
    expect(canTransition('DRAFT', 'SUBMITTED', 'STUDENT').code).toBe('UNKNOWN_ACTOR');
    expect(canTransition('DRAFT', 'SUBMITTED', 'toString').code).toBe('UNKNOWN_ACTOR');
  });
});

describe('canTransition(): wrong actor', () => {
  it.each([
    [null, 'DRAFT', 'ADMIN', 'Only the landlord can create a listing.'],
    ['DRAFT', 'SUBMITTED', 'ADMIN', 'Only the landlord can submit a listing for review.'],
    [
      'CHANGES_REQUESTED',
      'SUBMITTED',
      'ADMIN',
      'Only the landlord can submit a listing for review.',
    ],
    ['SUBMITTED', 'APPROVED', 'OWNER', 'Only a Stable admin can approve a listing.'],
    ['SUBMITTED', 'REJECTED', 'OWNER', 'Only a Stable admin can reject a listing.'],
    ['SUBMITTED', 'CHANGES_REQUESTED', 'OWNER', 'Only a Stable admin can request changes.'],
  ])('%s → %s is refused for %s', (from, to, wrongActor, reason) => {
    expect(canTransition(from, to, wrongActor, COMMENT)).toEqual({
      allowed: false,
      code: 'WRONG_ACTOR',
      reason,
    });
  });

  it('a landlord can never approve their own listing, even with a comment', () => {
    for (const from of ALL_STATES) {
      expect(canTransition(from, 'APPROVED', 'OWNER', COMMENT).allowed, from).toBe(false);
    }
  });
});

describe('canTransition(): final states', () => {
  it('final states are exactly rejected and archived', () => {
    expect([...FINAL_STATES].sort()).toEqual(['ARCHIVED', 'REJECTED']);
    expect(TRANSITIONS.some((t) => isFinal(t.from))).toBe(false);
  });

  it.each(['REJECTED', 'ARCHIVED'])('%s allows no further move, by anyone', (final) => {
    expect(isFinal(final)).toBe(true);
    for (const to of ALL_STATES) {
      for (const actor of ALL_ACTORS) {
        const result = canTransition(final, to, actor, COMMENT);
        expect(result, `${final} → ${to} by ${actor}`).toMatchObject({
          allowed: false,
          code: 'FINAL_STATE',
        });
        expect(result.reason).toMatch(/so it can't change any more\.$/);
      }
    }
    expect(allowedMoves(final, 'OWNER')).toEqual([]);
    expect(allowedMoves(final, 'ADMIN')).toEqual([]);
  });

  it('the other states are not final', () => {
    for (const s of ['DRAFT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED']) {
      expect(isFinal(s)).toBe(false);
    }
  });
});

describe('allowedMoves(): the buttons each person sees', () => {
  const actions = (from, actor) => allowedMoves(from, actor).map((m) => m.action);

  it('landlord: submit a draft or a returned listing, archive an approved one', () => {
    expect(actions('DRAFT', 'OWNER')).toEqual(['submit']);
    expect(actions('CHANGES_REQUESTED', 'OWNER')).toEqual(['submit']);
    expect(actions('SUBMITTED', 'OWNER')).toEqual([]);
    expect(actions('APPROVED', 'OWNER')).toEqual(['archive']);
  });

  it('admin: decide a submitted listing, archive an approved one, nothing else', () => {
    expect(actions('SUBMITTED', 'ADMIN').sort()).toEqual(['approve', 'reject', 'request changes']);
    expect(actions('APPROVED', 'ADMIN')).toEqual(['archive']);
    expect(actions('DRAFT', 'ADMIN')).toEqual([]);
    expect(actions('CHANGES_REQUESTED', 'ADMIN')).toEqual([]);
  });

  it('says which move needs a comment', () => {
    const moves = allowedMoves('SUBMITTED', 'ADMIN');
    expect(moves.find((m) => m.action === 'request changes')).toEqual({
      to: 'CHANGES_REQUESTED',
      action: 'request changes',
      commentRequired: true,
    });
    expect(moves.find((m) => m.action === 'approve').commentRequired).toBe(false);
  });
});

describe('editing and visibility helpers', () => {
  it('the text can change only as a draft or after changes were requested', () => {
    expect([...EDITABLE_STATES].sort()).toEqual(['CHANGES_REQUESTED', 'DRAFT']);
    for (const s of ALL_STATES) expect(canEdit(s), s).toBe(EDITABLE_STATES.includes(s));
    expect(canEdit('SUBMITTED')).toBe(false); // the admin reviews exactly what was submitted
    expect(canEdit('APPROVED')).toBe(false); // students see exactly what was approved
    expect(canEdit(undefined)).toBe(false);
  });

  it('a unit\'s "live" listing is any that is not rejected or archived', () => {
    expect([...LIVE_STATES].sort()).toEqual(
      ['APPROVED', 'CHANGES_REQUESTED', 'DRAFT', 'SUBMITTED'].sort(),
    );
    expect(LIVE_STATES.filter((s) => isFinal(s))).toEqual([]);
  });
});
