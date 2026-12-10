import { createHash } from 'node:crypto';
import { toDateKey } from '../utils/conflicts.js';

// Builds an iCalendar (.ics) file so panelists can import their schedule
// into Google Calendar or Outlook. Times are local (Asia/Manila).

function escapeText(value = '') {
  return String(value).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function stamp(dateKey, time) {
  return `${toDateKey(dateKey).replace(/-/g, '')}T${String(time).slice(0, 5).replace(':', '')}00`;
}

export function buildIcs(defenses, calendarName = 'Capstone Defense Schedule') {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const events = defenses.map(d => {
    // Stable id so re-importing updates the same event instead of duplicating it.
    const uid = createHash('sha1').update(`defense-${d.id}`).digest('hex') + '@capstone-defense';
    const panel = (d.panelists || []).map(p => p.name).join(', ');
    return [
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${now}`,
      `DTSTART;TZID=Asia/Manila:${stamp(d.defense_date, d.start_time)}`,
      `DTEND;TZID=Asia/Manila:${stamp(d.defense_date, d.end_time)}`,
      `SUMMARY:${escapeText(`Defense: ${d.group_name}`)}`,
      `LOCATION:${escapeText(d.room_name || '')}`,
      `DESCRIPTION:${escapeText(`${d.project_title || ''}\nPanel: ${panel}`)}`,
      'END:VEVENT'
    ].join('\r\n');
  });

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Capstone Defense Scheduling//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(calendarName)}`,
    ...events,
    'END:VCALENDAR'
  ].join('\r\n') + '\r\n';
}
