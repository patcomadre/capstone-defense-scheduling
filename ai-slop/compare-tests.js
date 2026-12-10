// Runs the same business-logic checks against the AI slop and the engineered
// scheduler, and prints which ones each version fails.  npm run test:slop
import * as slop from './scheduler.js';
import * as engineered from '../src/utils/conflicts.js';

const slot = { defense_date: '2027-01-11', start_time: '09:00', end_time: '11:00' };
const panel = [
  { id: 1, full_name: 'Carlo', load: 2 },
  { id: 2, full_name: 'Ana', load: 0 },
  { id: 3, full_name: 'Bea', load: 0 },
  { id: 4, full_name: 'Dan', load: 1 }
];

const cases = [
  ['Overlapping slots are a clash', v => v.overlaps('09:00', '10:00', '09:30', '10:30') === true],
  ['Back-to-back slots are NOT a clash', v => v.overlaps('09:00', '10:00', '10:00', '11:00') === false],
  ['9:00-9:30 vs 10:00-11:00 is NOT a clash', v => v.overlaps('09:00', '09:30', '10:00', '11:00') === false],
  ['Panelist with a class (no availability) is rejected', v =>
    v.isCoveredByAvailability(slot, []) === false],
  ['Availability ending too early is rejected', v =>
    v.isCoveredByAvailability(slot, [{ available_date: '2027-01-11', start_time: '08:00', end_time: '10:00' }]) === false],
  ['Availability covering the slot is accepted', v =>
    v.isCoveredByAvailability(slot, [{ available_date: '2027-01-11', start_time: '08:00', end_time: '12:00' }]) === true],
  ['Least-busy panelists are picked first', v =>
    JSON.stringify(v.pickPanelists(panel, 3)) === JSON.stringify([2, 3, 4])],
  ['Too few panelists is an error', v => {
    try { v.pickPanelists(panel.slice(0, 2), 3); return false; } catch { return true; }
  }],
  ['End time before start time is rejected', v => {
    try { v.validateTimeRange('10:00', '09:00'); return false; } catch { return true; }
  }]
];

const run = (impl, check) => { try { return check(impl); } catch { return false; } };
const rows = cases.map(([name, check]) => ({
  test: name,
  'AI slop': run(slop, check) ? 'pass' : 'FAIL',
  engineered: run(engineered, check) ? 'pass' : 'FAIL'
}));
console.table(rows);
const count = key => rows.filter(r => r[key] === 'pass').length;
console.log(`AI slop: ${count('AI slop')}/${rows.length} pass · engineered: ${count('engineered')}/${rows.length} pass`);
