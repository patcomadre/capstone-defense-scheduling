import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs } from '../src/services/ics.service.js';

const defense = {
  id: 7, defense_date: '2027-01-11', start_time: '08:00:00', end_time: '10:00:00',
  group_name: 'Group 1', project_title: 'Clinic Queue, Mobile App', room_name: 'CL-101',
  panelists: [{ id: 1, name: 'Ana Santos' }, { id: 2, name: 'Ben Cruz' }]
};

test('builds one VEVENT per defense with local start and end', () => {
  const ics = buildIcs([defense]);
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART;TZID=Asia\/Manila:20270111T080000/);
  assert.match(ics, /DTEND;TZID=Asia\/Manila:20270111T100000/);
  assert.match(ics, /SUMMARY:Defense: Group 1/);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
});

test('escapes commas and keeps a stable UID', () => {
  const a = buildIcs([defense]);
  const b = buildIcs([defense]);
  assert.match(a, /Clinic Queue\\, Mobile App/);
  assert.equal(a.match(/UID:(.+)/)[1], b.match(/UID:(.+)/)[1]);
});

test('boundary: an empty schedule is still a valid calendar', () => {
  const ics = buildIcs([]);
  assert.match(ics, /BEGIN:VCALENDAR[\s\S]*END:VCALENDAR/);
  assert.equal(ics.includes('BEGIN:VEVENT'), false);
});
