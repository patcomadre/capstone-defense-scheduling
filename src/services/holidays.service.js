// Philippine public holidays from Nager.Date (https://date.nager.at), no key needed.
// Results are cached per year because holidays rarely change.

const BASE_URL = process.env.HOLIDAY_API_URL || 'https://date.nager.at/api/v3/PublicHolidays';
const CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new Map(); // year -> { expires, holidays }

export function clearHolidayCache() {
  cache.clear();
}

// Uses a .then/.catch/.finally chain on purpose (course topic: Promises).
export function getPhHolidays(year) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) {
    return Promise.reject(new Error('Year must be between 2000 and 2100.'));
  }

  const cached = cache.get(y);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.holidays);

  const startedAt = Date.now();
  return fetch(`${BASE_URL}/${y}/PH`, { signal: AbortSignal.timeout(5000) })
    .then(response => {
      if (!response.ok) throw new Error(`Holiday API returned ${response.status}`);
      return response.json();
    })
    .then(data => {
      const holidays = data.map(h => ({ date: h.date, name: h.localName || h.name }));
      cache.set(y, { expires: Date.now() + CACHE_MS, holidays });
      return holidays;
    })
    .catch(error => {
      const reason = error.name === 'TimeoutError' ? 'timed out' : error.message;
      throw new Error(`Holiday service is unavailable right now (${reason}).`);
    })
    .finally(() => {
      if (process.env.NODE_ENV !== 'test') {
        console.log(`Holiday lookup for ${y} finished in ${Date.now() - startedAt}ms`);
      }
    });
}

// Returns the holiday on that date, or null. If the API is down it resolves
// to { unavailable: true } so scheduling still works (with a warning).
export async function findHoliday(dateKey) {
  try {
    const holidays = await getPhHolidays(String(dateKey).slice(0, 4));
    return holidays.find(h => h.date === String(dateKey).slice(0, 10)) || null;
  } catch {
    return { unavailable: true };
  }
}
