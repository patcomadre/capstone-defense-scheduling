import { AppError } from '../utils/errors.js';
import { toDateKey } from '../utils/conflicts.js';
import { roomColor } from '../../public/js/room-colors.js';

// Sends a user's published defense schedule by email through Resend
// (https://resend.com), with the .ics calendar file attached.
// Needs RESEND_API_KEY. EMAIL_FROM is optional: without a verified domain,
// Resend only allows onboarding@resend.dev as sender, and only to the email
// address of the Resend account owner.

const RESEND_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Defense Scheduler <onboarding@resend.dev>';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDay(value) {
  const [y, m, d] = toDateKey(value).split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

function fmtTime(value) {
  const [h, m] = String(value).slice(0, 5).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// Email clients ignore <style> and CSS variables, so every colour is inline.
export function buildScheduleEmail(name, defenses) {
  const rows = defenses.map(d => {
    const c = roomColor(d.room_id);
    const panel = (d.panelists || []).map(p => escapeHtml(p.name)).join(', ');
    return `
      <tr>
        <td style="border-left:6px solid ${c.main};background:${c.bg};padding:10px 12px;white-space:nowrap">${fmtDay(d.defense_date)}<br><span style="color:#5d5a7e">${fmtTime(d.start_time)} – ${fmtTime(d.end_time)}</span></td>
        <td style="background:${c.bg};padding:10px 12px"><b style="color:${c.ink}">${escapeHtml(d.group_name)}</b><br><span style="color:#5d5a7e">${escapeHtml(d.project_title || '')}</span></td>
        <td style="background:${c.bg};padding:10px 12px"><span style="display:inline-block;padding:2px 10px;border-radius:999px;border:1px solid ${c.main};color:${c.ink};font-weight:bold;white-space:nowrap">${escapeHtml(d.room_name || '')}</span></td>
        <td style="background:${c.bg};padding:10px 12px;color:#5d5a7e">${panel}</td>
      </tr>`;
  }).join('');

  const html = `
    <div style="font-family:Arial,sans-serif;color:#1b1846;max-width:720px">
      <p style="font-size:12px;letter-spacing:2px;color:#5d5a7e;margin:0">CAPSTONE DEFENSE SCHEDULE</p>
      <h2 style="margin:4px 0 4px">${escapeHtml(name)}</h2>
      <p style="color:#5d5a7e;margin:0 0 16px">Published schedules only. Open the attached .ics file to add them to Google Calendar.</p>
      ${defenses.length ? `
        <table style="border-collapse:separate;border-spacing:0 6px;width:100%;font-size:14px">
          <tr style="text-align:left;color:#5d5a7e;font-size:12px"><th style="padding:0 12px">Date / time</th><th style="padding:0 12px">Group / project</th><th style="padding:0 12px">Room</th><th style="padding:0 12px">Panel</th></tr>
          ${rows}
        </table>
        <p>Total defenses: <b>${defenses.length}</b></p>`
      : '<p>You have no published defenses yet.</p>'}
    </div>`;

  const text = [
    `Capstone defense schedule - ${name}`,
    '',
    ...(defenses.length
      ? defenses.map(d => `${fmtDay(d.defense_date)}, ${fmtTime(d.start_time)}-${fmtTime(d.end_time)} | ${d.group_name} | ${d.room_name}`)
      : ['You have no published defenses yet.'])
  ].join('\n');

  return { html, text };
}

export async function sendScheduleEmail({ to, name, defenses, ics }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new AppError(503, 'Email is not set up on the server yet (missing RESEND_API_KEY).');

  const { html, text } = buildScheduleEmail(name, defenses);
  let response;
  try {
    response = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || DEFAULT_FROM,
        to: [to],
        subject: `Your capstone defense schedule (${defenses.length} defense${defenses.length === 1 ? '' : 's'})`,
        html,
        text,
        attachments: [{ filename: 'defense-schedule.ics', content: Buffer.from(ics).toString('base64') }]
      }),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new AppError(503, 'The email service could not be reached. Try again later.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Resend explains the problem in `message`, e.g. the testing-mode limit.
    throw new AppError(502, `The email could not be sent: ${data.message || `email service answered ${response.status}`}`);
  }
  return { id: data.id };
}
