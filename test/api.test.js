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
const { default: nodemailer } = await import('nodemailer');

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

describe('availability', () => {
  const panelistToken = jwt.sign({ id: 5, name: 'Test Panelist', role: 'panelist' }, 'test-secret');
  const coordinatorToken = jwt.sign({ id: 2, name: 'Test Coordinator', role: 'coordinator' }, 'test-secret');
  const window = { available_date: '2027-01-20', start_time: '13:00', end_time: '17:00' };

  // Answers db.query by looking at the SQL text and records every call.
  function mockQueries(answers) {
    const calls = [];
    mock.method(db, 'query', async (sql, params) => {
      calls.push({ sql, params });
      for (const [pattern, result] of answers) if (pattern.test(sql)) return result;
      return rows();
    });
    return calls;
  }

  test('POST /api/availability as student -> 403', async () => {
    const res = await call('POST', '/api/availability', { token: studentToken, body: window });
    assert.equal(res.status, 403);
    assert.match(res.body.error, /not allowed/);
  });

  test('POST /api/availability with end before start -> 400', async () => {
    const res = await call('POST', '/api/availability', {
      token: panelistToken, body: { ...window, start_time: '17:00', end_time: '13:00' }
    });
    assert.equal(res.status, 400);
  });

  test('POST /api/availability as coordinator without a panelist -> 400', async () => {
    const res = await call('POST', '/api/availability', { token: coordinatorToken, body: window });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Choose a panelist.');
  });

  test('POST /api/availability overlapping a saved window -> 409', async () => {
    mockQueries([
      [/FROM users/, rows([{ id: 5 }])],
      [/start_time < \$4/, rows([{ id: 77 }])]
    ]);
    const res = await call('POST', '/api/availability', { token: panelistToken, body: window });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /overlaps/);
  });

  test('POST /api/availability as panelist -> 201 and saved for their own ID only', async () => {
    const calls = mockQueries([
      [/FROM users/, rows([{ id: 5 }])],
      [/INSERT INTO panelist_availability/, rows([{ id: 300, panelist_id: 5, ...window }])]
    ]);
    // A panelist cannot add a window for someone else, even by sending panelist_id.
    const res = await call('POST', '/api/availability', {
      token: panelistToken, body: { ...window, panelist_id: 99 }
    });
    assert.equal(res.status, 201);
    const insert = calls.find(c => /INSERT INTO panelist_availability/.test(c.sql));
    assert.equal(insert.params[0], 5);
  });

  test('boundary: a window starting when another ends is not an overlap -> 201', async () => {
    const calls = mockQueries([
      [/FROM users/, rows([{ id: 5 }])],
      [/INSERT INTO panelist_availability/, rows([{ id: 301, panelist_id: 5 }])]
    ]);
    const res = await call('POST', '/api/availability', {
      token: panelistToken, body: { ...window, start_time: '17:00', end_time: '19:00' }
    });
    assert.equal(res.status, 201);
    // The overlap query uses strict < and >, so 13:00-17:00 and 17:00-19:00 do not clash.
    const overlap = calls.find(c => /start_time < \$4/.test(c.sql));
    assert.match(overlap.sql, /start_time < \$4::time AND end_time > \$3::time/);
  });

  test('GET /api/availability as student -> 403', async () => {
    const res = await call('GET', '/api/availability', { token: studentToken });
    assert.equal(res.status, 403);
  });
});

describe('email schedule (Brevo, Gmail and Resend mocked)', () => {
  const tokenFor = id => jwt.sign({ id, name: 'Mail Panelist', role: 'panelist' }, 'test-secret');
  const defense = {
    id: 41, room_id: 3, room_name: 'CL-101', group_name: 'BSIT 4A <Group 1>', project_title: 'Inventory',
    defense_date: '2027-01-20', start_time: '13:00', end_time: '15:00', status: 'published',
    panelists: [{ id: 5, name: 'Andrea Bautista' }]
  };
  function mockDb() {
    mock.method(db, 'query', async sql => {
      if (/FROM users WHERE id/.test(sql)) return rows([{ full_name: 'Andrea Bautista', email: 'andrea@example.test' }]);
      return rows([defense]);
    });
  }
  afterEach(() => { delete process.env.RESEND_API_KEY; delete process.env.GMAIL_USER; delete process.env.GMAIL_APP_PASSWORD; delete process.env.BREVO_API_KEY; delete process.env.BREVO_SENDER; });

  test('POST /api/my-schedule/email with no email service set up -> 503', async () => {
    mockDb();
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(501) });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /BREVO_API_KEY and BREVO_SENDER/);
  });

  test('POST /api/my-schedule/email -> 200, sends colour-coded HTML, the PDF and the .ics to the account email', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    mockDb();
    let sent;
    mock.method(globalThis, 'fetch', async (url, options) => {
      sent = { url, options, body: JSON.parse(options.body) };
      return { ok: true, status: 200, json: async () => ({ id: 'email_123' }) };
    });
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(502) });
    assert.equal(res.status, 200);
    assert.equal(res.body.to, 'andrea@example.test');
    assert.equal(sent.url, 'https://api.resend.com/emails');
    assert.equal(sent.options.headers.Authorization, 'Bearer re_test_key');
    assert.deepEqual(sent.body.to, ['andrea@example.test']);
    assert.match(sent.body.html, /CL-101/);
    assert.match(sent.body.html, /border-left:6px solid #/);       // room colour bar
    assert.match(sent.body.html, /BSIT 4A &lt;Group 1&gt;/);        // HTML is escaped
    const files = Object.fromEntries(sent.body.attachments.map(a => [a.filename, Buffer.from(a.content, 'base64')]));
    assert.equal(files['defense-schedule.pdf'].subarray(0, 5).toString(), '%PDF-');
    const ics = files['defense-schedule.ics'].toString();
    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.match(ics, /LOCATION:CL-101/);
  });

  test('a second email within a minute -> 429', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    mockDb();
    mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => ({ id: 'x' }) }));
    const first = await call('POST', '/api/my-schedule/email', { token: tokenFor(503) });
    const second = await call('POST', '/api/my-schedule/email', { token: tokenFor(503) });
    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
  });

  test('Resend refuses (e.g. testing-mode recipient) -> 502 with its reason', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    mockDb();
    mock.method(globalThis, 'fetch', async () => ({
      ok: false, status: 403, json: async () => ({ message: 'You can only send testing emails to your own email address' })
    }));
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(504) });
    assert.equal(res.status, 502);
    assert.match(res.body.error, /only send testing emails/);
  });

  test('with GMAIL_USER and GMAIL_APP_PASSWORD -> sends through Gmail SMTP, not Resend', async () => {
    process.env.GMAIL_USER = 'sender@example.test';
    process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
    process.env.RESEND_API_KEY = 're_test_key';
    mockDb();
    const fetchMock = mock.method(globalThis, 'fetch', async () => { throw new Error('Resend must not be called'); });
    let options;
    let mail;
    mock.method(nodemailer, 'createTransport', opts => {
      options = opts;
      return { sendMail: async m => { mail = m; return { messageId: '<gmail-1@example.test>' }; } };
    });
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(505) });
    assert.equal(res.status, 200);
    assert.equal(fetchMock.mock.callCount(), 0);
    assert.equal(options.host, 'smtp.gmail.com');
    assert.equal(options.auth.pass, 'abcdefghijklmnop');           // spaces from Google are removed
    assert.equal(mail.from, 'Defense Scheduler <sender@example.test>');
    assert.equal(mail.to, 'andrea@example.test');
    assert.deepEqual(mail.attachments.map(a => a.filename), ['defense-schedule.pdf', 'defense-schedule.ics']);
    assert.match(mail.html, /border-left:6px solid #/);
  });

  test('with BREVO_API_KEY and BREVO_SENDER -> sends through the Brevo API first', async () => {
    process.env.BREVO_API_KEY = 'xkeysib-test';
    process.env.BREVO_SENDER = 'sender@example.test';
    process.env.GMAIL_USER = 'sender@example.test';
    process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
    mockDb();
    const smtp = mock.method(nodemailer, 'createTransport', () => { throw new Error('Gmail must not be used'); });
    const fetchMock = mock.method(globalThis, 'fetch', async () =>
      new Response(JSON.stringify({ messageId: '<brevo-1@example.test>' }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(507) });
    assert.equal(res.status, 200);
    assert.equal(smtp.mock.callCount(), 0);
    const [url, init] = fetchMock.mock.calls[0].arguments;
    assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(init.headers['api-key'], 'xkeysib-test');
    const body = JSON.parse(init.body);
    assert.deepEqual(body.sender, { name: 'Defense Scheduler', email: 'sender@example.test' });
    assert.deepEqual(body.to, [{ email: 'andrea@example.test' }]);
    assert.match(body.htmlContent, /border-left:6px solid #/);
    const files = Object.fromEntries(body.attachment.map(a => [a.name, Buffer.from(a.content, 'base64').toString('latin1')]));
    assert.ok(files['defense-schedule.pdf'].startsWith('%PDF-'));
    assert.match(files['defense-schedule.ics'], /BEGIN:VCALENDAR/);
  });

  test('Brevo refuses (e.g. sender not verified) -> 502 with its reason', async () => {
    process.env.BREVO_API_KEY = 'xkeysib-test';
    process.env.BREVO_SENDER = 'sender@example.test';
    mockDb();
    mock.method(globalThis, 'fetch', async () =>
      new Response(JSON.stringify({ code: 'unauthorized', message: 'Sender not valid' }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(508) });
    assert.equal(res.status, 502);
    assert.match(res.body.error, /Sender not valid/);
  });

  test('Gmail refuses the login -> 502 with a clear message', async () => {
    process.env.GMAIL_USER = 'sender@example.test';
    process.env.GMAIL_APP_PASSWORD = 'wrong';
    mockDb();
    mock.method(nodemailer, 'createTransport', () => ({
      sendMail: async () => { throw Object.assign(new Error('Invalid login'), { code: 'EAUTH' }); }
    }));
    const res = await call('POST', '/api/my-schedule/email', { token: tokenFor(506) });
    assert.equal(res.status, 502);
    assert.match(res.body.error, /Gmail refused the login/);
  });

  test('POST /api/my-schedule/email without a token -> 401', async () => {
    const res = await call('POST', '/api/my-schedule/email');
    assert.equal(res.status, 401);
  });
});

describe('schedule PDF', () => {
  const panelistToken = jwt.sign({ id: 5, name: 'Andrea Bautista', role: 'panelist' }, 'test-secret');
  const defense = {
    id: 41, room_id: 3, room_name: 'CL-101', group_name: 'BSIT 4A - Group 1', project_title: 'Inventory',
    defense_date: '2027-01-20', start_time: '13:00', end_time: '15:00', status: 'published',
    panelists: [{ id: 5, name: 'Andrea Bautista' }]
  };

  test('GET /api/my-schedule.pdf -> 200 application/pdf', async () => {
    mock.method(db, 'query', async () => rows([defense]));
    const res = await realFetch(baseUrl + '/api/my-schedule.pdf', { headers: { Authorization: `Bearer ${panelistToken}` } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/pdf/);
    assert.match(res.headers.get('content-disposition'), /defense-schedule\.pdf/);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  });

  test('GET /api/my-schedule.pdf without a token -> 401', async () => {
    const res = await call('GET', '/api/my-schedule.pdf');
    assert.equal(res.status, 401);
  });

  test('GET /api/panelists/:id/schedule.pdf as student -> 403', async () => {
    const res = await call('GET', '/api/panelists/5/schedule.pdf', { token: studentToken });
    assert.equal(res.status, 403);
  });

  test('GET /api/panelists/:id/schedule.pdf for an unknown panelist -> 404', async () => {
    mock.method(db, 'query', async () => rows());
    const res = await call('GET', '/api/panelists/999/schedule.pdf', { token: adminToken });
    assert.equal(res.status, 404);
  });

  test('buildSchedulePdf handles an empty schedule and many rows (page break)', async () => {
    const { buildSchedulePdf } = await import('../src/services/pdf.service.js');
    const empty = await buildSchedulePdf('Nobody', []);
    assert.equal(empty.subarray(0, 5).toString(), '%PDF-');
    const many = await buildSchedulePdf('Busy', Array.from({ length: 30 }, (_, i) => ({ ...defense, id: i, room_id: i })));
    const pages = (many.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    assert.ok(pages >= 2, `expected a page break, got ${pages} page(s)`);
  });
});
