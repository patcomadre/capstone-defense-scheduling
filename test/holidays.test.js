import { describe, test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getPhHolidays, findHoliday, clearHolidayCache } from '../src/services/holidays.service.js';

process.env.NODE_ENV = 'test';

const fakeResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
});

describe('holiday service (Nager.Date, mocked)', () => {
  beforeEach(() => clearHolidayCache());
  afterEach(() => mock.restoreAll());

  test('resolves with only date and name, and caches the year', async () => {
    const fetchMock = mock.method(globalThis, 'fetch', async () => fakeResponse(200, [
      { date: '2027-01-01', localName: "New Year's Day", name: "New Year's Day", countryCode: 'PH' }
    ]));
    const first = await getPhHolidays(2027);
    const second = await getPhHolidays(2027);
    assert.deepEqual(first, [{ date: '2027-01-01', name: "New Year's Day" }]);
    assert.deepEqual(second, first);
    assert.equal(fetchMock.mock.callCount(), 1, 'second call should come from the cache');
  });

  test('rejects with a friendly message when the API returns 500', async () => {
    mock.method(globalThis, 'fetch', async () => fakeResponse(500, {}));
    await assert.rejects(getPhHolidays(2027), /Holiday service is unavailable.*500/);
  });

  test('rejects when the network fails', async () => {
    mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
    await assert.rejects(getPhHolidays(2027), /unavailable/);
  });

  test('rejects an invalid year without calling the API', async () => {
    const fetchMock = mock.method(globalThis, 'fetch', async () => fakeResponse(200, []));
    await assert.rejects(getPhHolidays(1800), /between 2000 and 2100/);
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  test('findHoliday returns the holiday, null, or {unavailable}', async () => {
    mock.method(globalThis, 'fetch', async () => fakeResponse(200, [{ date: '2027-04-09', localName: 'Araw ng Kagitingan' }]));
    assert.equal((await findHoliday('2027-04-09')).name, 'Araw ng Kagitingan');
    assert.equal(await findHoliday('2027-04-10'), null);

    clearHolidayCache();
    mock.restoreAll();
    mock.method(globalThis, 'fetch', async () => fakeResponse(503, {}));
    assert.deepEqual(await findHoliday('2027-04-09'), { unavailable: true });
  });
});
