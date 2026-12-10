import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  timeToMinutes, validateTimeRange, overlaps, findConflicts,
  isCoveredByAvailability, pickPanelists, toDateKey
} from '../src/utils/conflicts.js';

describe('timeToMinutes', () => {
  test('converts HH:MM and HH:MM:SS', () => {
    assert.equal(timeToMinutes('09:30'), 570);
    assert.equal(timeToMinutes('09:30:00'), 570);
  });
  test('rejects invalid times', () => {
    assert.throws(() => timeToMinutes('25:00'), /Invalid time/);
    assert.throws(() => timeToMinutes('abc'), /Invalid time/);
  });
  test('boundary: midnight and 23:59', () => {
    assert.equal(timeToMinutes('00:00'), 0);
    assert.equal(timeToMinutes('23:59'), 1439);
  });
});

describe('validateTimeRange', () => {
  test('returns the duration in minutes', () => {
    assert.equal(validateTimeRange('08:00', '10:00'), 120);
  });
  test('rejects end before start', () => {
    assert.throws(() => validateTimeRange('10:00', '09:00'), /End time must be later/);
  });
  test('boundary: equal start and end is rejected', () => {
    assert.throws(() => validateTimeRange('10:00', '10:00'), /End time must be later/);
  });
});

describe('overlaps', () => {
  test('detects overlapping ranges', () => {
    assert.equal(overlaps('09:00', '10:00', '09:30', '10:30'), true);
  });
  test('separate ranges do not overlap', () => {
    assert.equal(overlaps('08:00', '09:00', '13:00', '14:00'), false);
  });
  test('boundary: back-to-back ranges do not overlap', () => {
    assert.equal(overlaps('09:00', '10:00', '10:00', '11:00'), false);
    assert.equal(overlaps('09:00:00', '10:00:00', '10:00', '11:00'), false);
  });
});

describe('findConflicts', () => {
  const base = { id: 99, defense_date: '2027-01-11', room_id: 1, start_time: '09:00', end_time: '10:00', panelist_ids: [5] };
  test('finds a same-room clash', () => {
    assert.equal(findConflicts(base, [{ ...base, id: 1, panelist_ids: [] }]).length, 1);
  });
  test('finds a same-panelist clash in another room', () => {
    assert.equal(findConflicts(base, [{ ...base, id: 2, room_id: 7, panelist_ids: [5] }]).length, 1);
  });
  test('ignores other days, cancelled defenses and itself', () => {
    const others = [
      { ...base, id: 3, defense_date: '2027-01-12' },
      { ...base, id: 4, status: 'cancelled' },
      { ...base }
    ];
    assert.equal(findConflicts(base, others).length, 0);
  });
});

describe('isCoveredByAvailability', () => {
  const slot = { defense_date: '2027-01-11', start_time: '09:00', end_time: '11:00' };
  test('covered by a wider window', () => {
    assert.equal(isCoveredByAvailability(slot, [{ available_date: '2027-01-11', start_time: '08:00', end_time: '12:00' }]), true);
  });
  test('not covered when the window ends too early or is another day', () => {
    assert.equal(isCoveredByAvailability(slot, [
      { available_date: '2027-01-11', start_time: '08:00', end_time: '10:30' },
      { available_date: '2027-01-12', start_time: '08:00', end_time: '12:00' }
    ]), false);
  });
  test('boundary: window exactly equal to the slot counts', () => {
    assert.equal(isCoveredByAvailability(slot, [{ available_date: '2027-01-11', start_time: '09:00:00', end_time: '11:00:00' }]), true);
  });
});

describe('pickPanelists', () => {
  const candidates = [
    { id: 1, full_name: 'Carlo', load: 2 },
    { id: 2, full_name: 'Ana', load: 0 },
    { id: 3, full_name: 'Bea', load: 0 },
    { id: 4, full_name: 'Dan', load: 1 }
  ];
  test('prefers the least busy, then alphabetical', () => {
    assert.deepEqual(pickPanelists(candidates, 3), [2, 3, 4]);
  });
  test('throws when too few panelists are free', () => {
    assert.throws(() => pickPanelists(candidates.slice(0, 2), 3), /Only 2 panelist/);
  });
  test('boundary: exactly enough candidates', () => {
    assert.equal(pickPanelists(candidates.slice(0, 3), 3).length, 3);
    assert.throws(() => pickPanelists(candidates, 0), /positive/);
  });
});

test('toDateKey handles strings and Date objects', () => {
  assert.equal(toDateKey('2027-01-11T00:00:00Z'), '2027-01-11');
  assert.equal(toDateKey(new Date(2027, 0, 11)), '2027-01-11');
});
