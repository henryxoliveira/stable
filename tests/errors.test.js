/**
 * What the central error handler writes to the server log. In production only a
 * short summary (name, code, message, route pattern; no message for Prisma errors,
 * since it can contain query values); elsewhere the full error.
 * Uses a tiny Express app with the real error handler; no database.
 */
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/errors.js';

const ID = '11111111-1111-4111-8111-111111111111';

/** An unexpected error shaped like a Prisma error, with private data in its fields. */
function prismaLikeError() {
  const err = new Error('Unique constraint failed: alice@scu.edu already exists');
  err.name = 'PrismaClientKnownRequestError';
  err.code = 'P2002';
  err.meta = { target: ['email'], value: 'alice@scu.edu' };
  return err;
}

/** An ordinary unexpected error (a bug in our own code). */
function plainError() {
  return new TypeError("Cannot read properties of undefined (reading 'id')");
}

function buildApp(makeError) {
  const app = express();
  app.get('/api/things/:id', () => {
    throw makeError();
  });
  app.use(errorHandler);
  return app;
}

/** Run one failing request as if NODE_ENV were `env`, and return what was logged. */
async function logFor(env, makeError = prismaLikeError) {
  const saved = { isProduction: config.isProduction, isTest: config.isTest };
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    config.isProduction = env === 'production';
    config.isTest = false; // the handler doesn't log at all in tests
    const res = await request(buildApp(makeError)).get(`/api/things/${ID}?email=alice@scu.edu`);
    expect(res.status).toBe(500);
    expect(spy).toHaveBeenCalledTimes(1);
    return { logged: spy.mock.calls[0][0], body: res.body };
  } finally {
    Object.assign(config, saved);
  }
}

afterEach(() => vi.restoreAllMocks());

describe('server log for unexpected errors', () => {
  it('in production a Prisma error logs only name, code, and the route pattern (no message, ids, query, or meta)', async () => {
    const { logged, body } = await logFor('production');
    expect(logged).toEqual({
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      route: 'GET /api/things/:id',
    });
    expect(JSON.stringify(logged)).not.toContain('alice@scu.edu');
    expect(JSON.stringify(logged)).not.toContain(ID);
    // The client still gets the generic message and no stack.
    expect(body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'Something went wrong.' });
  });

  it('in production any other error logs name, code, message, and the route pattern', async () => {
    const { logged } = await logFor('production', plainError);
    expect(logged).toEqual({
      name: 'TypeError',
      code: undefined,
      message: "Cannot read properties of undefined (reading 'id')",
      route: 'GET /api/things/:id',
    });
    expect(JSON.stringify(logged)).not.toContain(ID);
  });

  it('outside production logs the full error object (stack and all)', async () => {
    const { logged } = await logFor('development');
    expect(logged).toBeInstanceOf(Error);
    expect(logged.meta.value).toBe('alice@scu.edu');
    expect(logged.stack).toBeTruthy();
  });
});
