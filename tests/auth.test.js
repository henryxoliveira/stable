/**
 * Registration, login, logout, and the rules around who may register as what.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from './helpers/db.js';
import {
  DEFAULT_PASSWORD,
  getCsrfToken,
  login,
  logout,
  newAgent,
  postForm,
  register,
} from './helpers/http.js';
import { LOGIN_FAILURES_PER_EMAIL } from '../src/middleware/rateLimit.js';
import { SESSION_ABSOLUTE_LIFETIME_MS } from '../src/middleware/auth.js';

beforeEach(resetDb);

describe('registration', () => {
  it('registers an @scu.edu student as ACTIVE, logs them in, and hashes the password with argon2id', async () => {
    const agent = newAgent();
    const res = await register(agent, { email: 'Alice@SCU.edu', role: 'STUDENT' });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/dashboard');

    const user = await prisma.user.findUnique({ where: { email: 'alice@scu.edu' } }); // lowercased
    expect(user).toMatchObject({ role: 'STUDENT', status: 'ACTIVE' });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(DEFAULT_PASSWORD);

    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('alice@scu.edu');
    expect(me.body.user).not.toHaveProperty('passwordHash');
  });

  it('rejects a student email outside @scu.edu (including look-alike domains)', async () => {
    for (const email of ['bob@gmail.com', 'bob@scu.edu.evil.com', 'bob@notscu.edu']) {
      const res = await register(newAgent(), { email, role: 'STUDENT' });
      expect(res.status).toBe(400);
      expect(res.text).toContain('@scu.edu');
    }
    expect(await prisma.user.count()).toBe(0);
  });

  it('cannot create an ADMIN through public registration', async () => {
    const res = await register(newAgent(), { email: 'mallory@scu.edu', role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(0);
    expect(await prisma.user.count()).toBe(0);
  });

  it('registers a landlord (any email domain) as PENDING', async () => {
    const res = await register(newAgent(), { email: 'owner@example.com', role: 'LANDLORD' });
    expect(res.status).toBe(302);
    const user = await prisma.user.findUnique({ where: { email: 'owner@example.com' } });
    expect(user).toMatchObject({ role: 'LANDLORD', status: 'PENDING' });
  });

  it('rejects missing fields, a short password, and a duplicate email', async () => {
    const missing = await postForm(
      newAgent(),
      '/register',
      { role: 'STUDENT' },
      { tokenFrom: '/register' },
    );
    expect(missing.status).toBe(400);

    const short = await register(newAgent(), { email: 'carol@scu.edu', password: 'short' });
    expect(short.status).toBe(400);
    expect(short.text).toContain('at least 10 characters');

    await register(newAgent(), { email: 'dave@scu.edu' });
    const dup = await register(newAgent(), { email: 'dave@scu.edu' });
    expect(dup.status).toBe(409);
    expect(await prisma.user.count()).toBe(1);
  });

  it('rejects a form post without a CSRF token', async () => {
    const res = await newAgent()
      .post('/register')
      .type('form')
      .send({ email: 'eve@scu.edu', password: DEFAULT_PASSWORD, role: 'STUDENT' });
    expect(res.status).toBe(403);
    expect(await prisma.user.count()).toBe(0);
  });
});

describe('login and logout', () => {
  beforeEach(async () => {
    await register(newAgent(), { email: 'frank@scu.edu' });
  });

  it('logs in with correct credentials and gets a new session id (no fixation)', async () => {
    const agent = newAgent();
    // Visiting /login creates a pre-login session (for the CSRF token).
    const before = (await agent.get('/login')).headers['set-cookie']?.[0];
    const res = await login(agent, 'frank@scu.edu');
    expect(res.status).toBe(302);
    const after = res.headers['set-cookie']?.[0];
    expect(after).toBeDefined();
    expect(after.split(';')[0]).not.toBe(before?.split(';')[0]);
    expect(after).toMatch(/HttpOnly/i);
    expect(after).toMatch(/SameSite=Lax/i);
    expect((await agent.get('/api/me')).status).toBe(200);
  });

  it('gives the same generic error for a wrong password and an unknown email', async () => {
    const wrong = await login(newAgent(), 'frank@scu.edu', 'not-the-password');
    const unknown = await login(newAgent(), 'nobody@scu.edu', 'not-the-password');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.text).toContain('Invalid email or password.');
    expect(unknown.text).toContain('Invalid email or password.');
  });

  it('logout destroys the session on the server: the old cookie no longer works', async () => {
    const agent = newAgent();
    const res = await login(agent, 'frank@scu.edu');
    const oldCookie = res.headers['set-cookie'][0].split(';')[0]; // "stable.sid=s%3A<sid>.<signature>"
    const sid = decodeURIComponent(oldCookie.split('=')[1]).slice(2).split('.')[0];
    expect(await prisma.session.findUnique({ where: { sid } })).not.toBeNull();

    const out = await logout(agent);
    expect(out.status).toBe(302);
    expect(out.headers.location).toBe('/login');
    expect(out.headers['set-cookie'][0]).toMatch(/stable\.sid=;/); // cookie cleared in the browser

    // The row is gone from Postgres...
    expect(await prisma.session.findUnique({ where: { sid } })).toBeNull();
    // ...so replaying the old cookie (e.g. a stolen copy) is rejected.
    const replay = await newAgent().get('/api/me').set('Cookie', oldCookie);
    expect(replay.status).toBe(401);
  });

  it('a suspended user cannot log in, and an existing session stops working', async () => {
    const agent = newAgent();
    await login(agent, 'frank@scu.edu');
    await prisma.user.update({ where: { email: 'frank@scu.edu' }, data: { status: 'SUSPENDED' } });
    expect((await agent.get('/api/me')).status).toBe(401);
    expect((await login(newAgent(), 'frank@scu.edu')).status).toBe(401);
  });

  it("a suspended user's POST with their old session and token is refused cleanly (no 500)", async () => {
    const agent = newAgent();
    const res = await login(agent, 'frank@scu.edu');
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const sid = decodeURIComponent(cookie.split('=')[1]).slice(2).split('.')[0];
    const token = await getCsrfToken(agent, '/groups'); // valid while still active
    await prisma.user.update({ where: { email: 'frank@scu.edu' }, data: { status: 'SUSPENDED' } });

    const form = await agent.post('/groups').type('form').send({ term: 'FALL_2026', _csrf: token });
    expect(form.status).toBe(403); // the old session (and its token) is gone
    expect(form.text).toContain('Invalid or missing form token');
    expect(await prisma.session.findUnique({ where: { sid } })).toBeNull();

    const api = await agent // the same, as a fetch() call
      .post('/groups')
      .set('x-csrf-token', token)
      .set('Accept', 'application/json')
      .send({ term: 'FALL_2026' });
    expect(api.status).toBe(403);
    expect(api.body.error.code).toBe('CSRF_INVALID');
    expect(await prisma.roommateGroup.count()).toBe(0);
  });
});

// The per-email limiter keeps its counts for the whole file (one app per test file),
// so each test below uses its own email addresses.
describe('login limit per email (failed attempts only)', () => {
  it(`after ${LOGIN_FAILURES_PER_EMAIL} wrong passwords even the right one gets 429, whatever the IP or letter case`, async () => {
    await register(newAgent(), { email: 'gina@scu.edu' });
    for (let i = 1; i <= LOGIN_FAILURES_PER_EMAIL; i += 1) {
      // A new agent each time, like guesses from different browsers.
      const res = await login(
        newAgent(),
        i % 2 ? 'gina@scu.edu' : 'GINA@SCU.edu',
        'wrong-password',
      );
      expect(res.status, `attempt ${i}`).toBe(401);
    }
    const blocked = await login(newAgent(), ' Gina@scu.edu ');
    expect(blocked.status).toBe(429);
    expect(blocked.text).toContain('Too many attempts. Please wait a few minutes.');

    // Other accounts are unaffected.
    await register(newAgent(), { email: 'hal@scu.edu' });
    expect((await login(newAgent(), 'hal@scu.edu')).status).toBe(302);
  });

  it("an unknown email is limited the same way, with the same response (doesn't reveal who has an account)", async () => {
    await register(newAgent(), { email: 'ivy@scu.edu' });
    const responses = { known: [], unknown: [] };
    for (let i = 0; i <= LOGIN_FAILURES_PER_EMAIL; i += 1) {
      responses.known.push(await login(newAgent(), 'ivy@scu.edu', 'wrong-password'));
      responses.unknown.push(await login(newAgent(), 'ghost@scu.edu', 'wrong-password'));
    }
    const statuses = (list) => list.map((r) => r.status);
    expect(statuses(responses.known)).toEqual([401, 401, 401, 401, 401, 429]);
    expect(statuses(responses.unknown)).toEqual(statuses(responses.known));
    expect(responses.unknown.at(-1).text).toBe(responses.known.at(-1).text);
  });

  it("successful logins don't count", async () => {
    await register(newAgent(), { email: 'jay@scu.edu' });
    for (let i = 1; i <= LOGIN_FAILURES_PER_EMAIL + 2; i += 1) {
      expect((await login(newAgent(), 'jay@scu.edu')).status, `login ${i}`).toBe(302);
    }
    // Four failures after all those successes are still under the limit.
    for (let i = 1; i < LOGIN_FAILURES_PER_EMAIL; i += 1) {
      expect((await login(newAgent(), 'jay@scu.edu', 'wrong-password')).status).toBe(401);
    }
    expect((await login(newAgent(), 'jay@scu.edu')).status).toBe(302);
  });
});

describe('absolute session lifetime (30 days)', () => {
  const DAY = 24 * 60 * 60 * 1000;

  /** Log in, then return the session id behind the agent's cookie. */
  async function loggedIn(email) {
    await register(newAgent(), { email });
    const agent = newAgent();
    const res = await login(agent, email);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const sid = decodeURIComponent(cookie.split('=')[1]).slice(2).split('.')[0];
    return { agent, sid };
  }

  /** Rewrite the stored session's login time (undefined removes it). */
  async function setLoginAt(sid, loginAt) {
    const row = await prisma.session.findUnique({ where: { sid } });
    const sess = { ...row.sess, loginAt };
    if (loginAt === undefined) delete sess.loginAt;
    await prisma.session.update({ where: { sid }, data: { sess } });
  }

  it('login stores the login time in the session', async () => {
    const before = Date.now();
    const { sid } = await loggedIn('kim@scu.edu');
    const { sess } = await prisma.session.findUnique({ where: { sid } });
    expect(sess.loginAt).toBeGreaterThanOrEqual(before);
    expect(sess.loginAt).toBeLessThanOrEqual(Date.now());
  });

  it('a session used every day still ends 30 days after login', async () => {
    const { agent, sid } = await loggedIn('lou@scu.edu');

    await setLoginAt(sid, Date.now() - 29 * DAY);
    expect((await agent.get('/api/me')).status).toBe(200); // 29 days: still fine

    await setLoginAt(sid, Date.now() - SESSION_ABSOLUTE_LIFETIME_MS - 60_000);
    expect((await agent.get('/api/me')).status).toBe(401);
    expect(await prisma.session.findUnique({ where: { sid } })).toBeNull(); // row deleted
    const page = await agent.get('/dashboard');
    expect(page.status).toBe(302);
    expect(page.headers.location).toBe('/login');

    // Logging in again works and starts a fresh 30 days.
    expect((await login(agent, 'lou@scu.edu')).status).toBe(302);
    expect((await agent.get('/api/me')).status).toBe(200);
  });

  it('a session from before this rule (no login time) is ended too', async () => {
    const { agent, sid } = await loggedIn('max@scu.edu');
    await setLoginAt(sid, undefined);
    expect((await agent.get('/api/me')).status).toBe(401);
    expect(await prisma.session.findUnique({ where: { sid } })).toBeNull();
  });
});
