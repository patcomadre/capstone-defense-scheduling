// Endpoint tests: the real Express app runs on a random port and is called
// with fetch. The database and the holiday API are mocked, so these tests
// need no PostgreSQL and no internet.
import { describe, test, before, after, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';

const { default: app } = await import('../src/app.js');
const { db } = await import('../src/config/db.js');
const { clearHolidayCache } = await import('../src/services/holidays.service.js');

// Keep the real fetch for calling our own server; tests mock globalThis.fetch.
const realFetch = globalThis.fetch;
let server;
let baseUrl;
const adminToken = jwt.sign({ id: 1, name: 'Test Admin', role: 'admin' }, 'test-secret');
const studentToken = jwt.sign({ id: 9, name: 'Test Student', role: 'student' }, 'test-secret');

async function call(method, path, { token, body } = {}) {
  const res = await realFetch(baseUrl + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

const rows = (list = []) => ({ rows: list, rowCount: list.length });

// A fake transaction client that answers by looking at the SQL text.
function fakeClient(answers) {
  return {
    query: async sql => {
      for (const [pattern, result] of answers) if (pattern.test(sql)) return result;
      return rows();
    },
    release: () => {}
  };
}

before(async () => {
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
afterEach(() => { mock.restoreAll(); clearHolidayCache(); });

describe('public endpoints', () => {
  test('GET /api/health -> 200', async () => {
    const res = await call('GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
  });

  test('GET /api/rooms without a token -> 401 with { error }', async () => {
    const res = await call('GET', '/api/rooms');
    assert.equal(res.status, 401);
    assert.equal(typeof res.body.error, 'string');
  });

  test('POST /api/auth/login with no body -> 400 (no crash)', async () => {
    const res = await call('POST', '/api/auth/login', { body: {} });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /email/i);
  });

  test('POST /api/auth/register rejects admin role -> 400', async () => {
    const res = await call('POST', '/api/auth/register', {
      body: { full_name: 'X', email: 'x@defense.test', password: 'abc12345', role: 'admin' }
    });
    assert.equal(res.status, 400);
  });

  test('POST /api/auth/register success -> 201 with token', async () => {
    mock.method(db, 'query', async () => rows([{ id: 50, full_name: 'New User', email: 'new@defense.test', role: 'student' }]));
    const res = await call('POST', '/api/auth/register', {
      body: { full_name: 'New User', email: 'new@defense.test', password: 'abc12345', role: 'student' }
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.token);
    assert.equal(res.body.user.role, 'student');
  });

  test('POST /api/auth/register duplicate email -> 409', async () => {
    mock.method(db, 'query', async () => { throw Object.assign(new Error('dup'), { code: '23505' }); });
    const res = await call('POST', '/api/auth/register', {
      body: { full_name: 'New User', email: 'new@defense.test', password: 'abc12345', role: 'student' }
    });
    assert.equal(res.status, 409);
  });
});

describe('rooms', () => {
  test('POST /api/rooms valid -> 201', async () => {
    mock.method(db, 'query', async () => rows([{ id: 1, name: 'CL-101', location: '', capacity: 30 }]));
    const res = await call('POST', '/api/rooms', { token: adminToken, body: { name: 'CL-101', capacity: 30 } });
    assert.equal(res.status, 201);
    assert.equal(res.body.name, 'CL-101');
  });

  test('POST /api/rooms invalid capacity -> 400', async () => {
    const res = await call('POST', '/api/rooms', { token: adminToken, body: { name: 'CL-101', capacity: 0 } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Capacity/);
  });

  test('POST /api/rooms as student -> 403', async () => {
    const res = await call('POST', '/api/rooms', { token: studentToken, body: { name: 'CL-101', capacity: 30 } });
    assert.equal(res.status, 403);
  });

  test('GET /api/rooms/999 -> 404', async () => {
    mock.method(db, 'query', async () => rows());
    const res = await call('GET', '/api/rooms/999', { token: adminToken });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Room not found.');
  });

  test('GET /api/rooms/abc -> 400', async () => {
    const res = await call('GET', '/api/rooms/abc', { token: adminToken });
    assert.equal(res.status, 400);
  });
});

describe('defenses', () => {
  const valid = { group_id: 1, room_id: 1, defense_date: '2027-01-11', start_time: '08:00', end_time: '10:00' };

  test('POST /api/defenses with end before start -> 400', async () => {
    const res = await call('POST', '/api/defenses', { token: adminToken, body: { ...valid, end_time: '07:00' } });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /End time/);
  });

  test('POST /api/defenses when the room is booked -> 409', async () => {
    mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => [] }));
    mock.method(db, 'connect', async () => fakeClient([
      [/FROM student_groups/, rows([{ id: 1 }])],
      [/FROM rooms WHERE id/, rows([{ id: 1, is_active: true }])],
      [/WHERE room_id = \$1/, rows([{ id: 77 }])]
    ]));
    const res = await call('POST', '/api/defenses', { token: adminToken, body: valid });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'Room is already booked during this time.');
  });

  test('POST /api/defenses with too few available panelists -> 409', async () => {
    mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => [] }));
    mock.method(db, 'connect', async () => fakeClient([
      [/FROM student_groups/, rows([{ id: 1 }])],
      [/FROM rooms WHERE id/, rows([{ id: 1, is_active: true }])],
      [/u\.role = 'panelist'/, rows([{ id: 4, full_name: 'Only One', load: 0 }])]
    ]));
    const res = await call('POST', '/api/defenses', { token: adminToken, body: valid });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /Only 1 panelist/);
  });

  test('POST /api/defenses on a public holiday -> 409', async () => {
    mock.method(globalThis, 'fetch', async () => ({
      ok: true, status: 200, json: async () => [{ date: '2027-01-11', localName: 'Test Holiday' }]
    }));
    const res = await call('POST', '/api/defenses', { token: adminToken, body: valid });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /public holiday/);
  });

  test('POST /api/defenses success -> 201 with 3 panelists', async () => {
    mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => [] }));
    mock.method(db, 'connect', async () => fakeClient([
      [/FROM student_groups/, rows([{ id: 1 }])],
      [/FROM rooms WHERE id/, rows([{ id: 1, is_active: true }])],
      [/u\.role = 'panelist'/, rows([
        { id: 4, full_name: 'Ana', load: 0 }, { id: 5, full_name: 'Ben', load: 1 },
        { id: 6, full_name: 'Cy', load: 0 }, { id: 7, full_name: 'Di', load: 0 }
      ])],
      [/INSERT INTO defenses/, rows([{ id: 10, ...valid, status: 'draft' }])]
    ]));
    const res = await call('POST', '/api/defenses', { token: adminToken, body: valid });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.assigned_panelists, [4, 6, 7]);
  });

  test('DELETE /api/defenses/12345 -> 404', async () => {
    mock.method(db, 'query', async () => rows());
    const res = await call('DELETE', '/api/defenses/12345', { token: adminToken });
    assert.equal(res.status, 404);
  });

  test('unknown /api route -> 404 JSON', async () => {
    const res = await call('GET', '/api/nope', { token: adminToken });
    assert.equal(res.status, 404);
    assert.match(res.body.error, /not found/);
  });
});

describe('holidays endpoint', () => {
  test('GET /api/holidays -> 200 from the (mocked) API', async () => {
    mock.method(globalThis, 'fetch', async () => ({
      ok: true, status: 200, json: async () => [{ date: '2027-12-25', localName: 'Christmas Day' }]
    }));
    const res = await call('GET', '/api/holidays?year=2027', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.holidays[0].name, 'Christmas Day');
  });

  test('GET /api/holidays when the API is down -> 503 friendly error', async () => {
    mock.method(globalThis, 'fetch', async () => { throw new Error('network down'); });
    const res = await call('GET', '/api/holidays?year=2027', { token: adminToken });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /unavailable/);
  });
});
