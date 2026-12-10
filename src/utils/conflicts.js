// Pure scheduling helpers (no database). Synchronous on purpose: they only
// do small in-memory computations, so they never block a request noticeably.

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

// '09:30' or '09:30:00' -> 570 (minutes after midnight)
export function timeToMinutes(value) {
  const match = TIME_PATTERN.exec(String(value ?? '').trim());
  if (!match) throw new Error(`Invalid time: ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isValidTime(value) {
  return TIME_PATTERN.test(String(value ?? '').trim());
}

// Throws when the range is not a real forward range.
export function validateTimeRange(start, end) {
  if (!isValidTime(start) || !isValidTime(end)) {
    throw new Error('Start and end time must use the HH:MM format.');
  }
  if (timeToMinutes(end) <= timeToMinutes(start)) {
    throw new Error('End time must be later than start time.');
  }
  return timeToMinutes(end) - timeToMinutes(start);
}

// Two half-open ranges [startA, endA) and [startB, endB) overlap.
// Back-to-back slots (10:00-11:00 then 11:00-12:00) do not overlap.
export function overlaps(startA, endA, startB, endB) {
  return timeToMinutes(startA) < timeToMinutes(endB) &&
    timeToMinutes(startB) < timeToMinutes(endA);
}

// Normalise a date that may come from pg as a Date object or a string.
export function toDateKey(value) {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

// Existing defenses that clash with the candidate on room or panelist.
export function findConflicts(candidate, existing) {
  const candidatePanelists = candidate.panelist_ids || [];
  return existing.filter(item =>
    item.id !== candidate.id &&
    item.status !== 'cancelled' &&
    toDateKey(item.defense_date) === toDateKey(candidate.defense_date) &&
    overlaps(candidate.start_time, candidate.end_time, item.start_time, item.end_time) &&
    (item.room_id === candidate.room_id ||
      candidatePanelists.some(id => (item.panelist_ids || []).includes(id))));
}

// True when one availability window fully covers the defense slot.
export function isCoveredByAvailability(slot, availabilityRows) {
  const start = timeToMinutes(slot.start_time);
  const end = timeToMinutes(slot.end_time);
  return availabilityRows.some(row =>
    toDateKey(row.available_date) === toDateKey(slot.defense_date) &&
    timeToMinutes(row.start_time) <= start &&
    timeToMinutes(row.end_time) >= end);
}

// Choose the panel: candidates with the fewest defenses that day first
// (spreads the load), then alphabetical. Throws when there are too few.
export function pickPanelists(candidates, panelSize = 3) {
  if (!Number.isInteger(panelSize) || panelSize < 1) {
    throw new Error('Panel size must be a positive whole number.');
  }
  if (candidates.length < panelSize) {
    throw new Error(
      `Only ${candidates.length} panelist(s) are available for this slot; ${panelSize} are needed. ` +
      'Ask panelists to submit availability or choose another time.'
    );
  }
  return [...candidates]
    .sort((a, b) =>
      (Number(a.load) || 0) - (Number(b.load) || 0) ||
      String(a.full_name).localeCompare(String(b.full_name)))
    .slice(0, panelSize)
    .map(candidate => candidate.id);
}
