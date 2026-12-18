import nodemailer from 'nodemailer';
import { AppError } from '../utils/errors.js';
import { fmtDay, fmtTime } from '../utils/format.js';
import { roomColor } from '../../public/js/room-colors.js';

// Sends a user's published defense schedule by email, with the schedule as a
// PDF and the .ics calendar file attached.
// Providers, in order of preference:
// - Brevo (BREVO_API_KEY + BREVO_SENDER, a sender email verified in Brevo):
//   HTTPS API, any recipient, 300 emails a day free. Works on Render's free
//   plan, which blocks outgoing SMTP.
// - Gmail (GMAIL_USER + GMAIL_APP_PASSWORD, a Google App Password): SMTP, so
//   it needs a host that allows outgoing SMTP.
// - Resend (RESEND_API_KEY, optional EMAIL_FROM): without a verified domain it
//   only sends from onboarding@resend.dev to the Resend account owner.

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
const RESEND_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Defense Scheduler <onboarding@resend.dev>';

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
      <p style="color:#5d5a7e;margin:0 0 16px">Published schedules only. The same schedule is attached as a PDF; open the .ics file to add it to Google Calendar.</p>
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

// Brevo, then Gmail, then Resend: whichever is set up first. All get the same message.
export function emailProvider() {
  if (process.env.BREVO_API_KEY && process.env.BREVO_SENDER) return 'brevo';
  if (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD) return 'gmail';
  if (process.env.RESEND_API_KEY) return 'resend';
  return null;
}

function buildMessage({ to, name, defenses, ics, pdf }) {
  const { html, text } = buildScheduleEmail(name, defenses);
  return {
    to,
    subject: `Your capstone defense schedule (${defenses.length} defense${defenses.length === 1 ? '' : 's'})`,
    html,
    text,
    attachments: [
      ...(pdf ? [{ filename: 'defense-schedule.pdf', content: Buffer.from(pdf), contentType: 'application/pdf' }] : []),
      { filename: 'defense-schedule.ics', content: Buffer.from(ics), contentType: 'text/calendar' }
    ]
  };
}

async function sendWithGmail(message) {
  const user = process.env.GMAIL_USER;
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass: String(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, '') },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
  try {
    const info = await transport.sendMail({ ...message, from: `Defense Scheduler <${user}>` });
    return { id: info.messageId };
  } catch (error) {
    if (error.code === 'EAUTH') {
      throw new AppError(502, 'The email could not be sent: Gmail refused the login. Check GMAIL_USER and GMAIL_APP_PASSWORD.');
    }
    if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS'].includes(error.code)) {
      throw new AppError(503, 'The email service could not be reached. Try again later.');
    }
    throw new AppError(502, `The email could not be sent: ${error.message}`);
  }
}

async function sendWithBrevo(message) {
  let response;
  try {
    response = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Defense Scheduler', email: process.env.BREVO_SENDER },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
        attachment: message.attachments.map(a => ({ name: a.filename, content: a.content.toString('base64') }))
      }),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new AppError(503, 'The email service could not be reached. Try again later.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Brevo explains the problem in `message`, e.g. an unverified sender.
    throw new AppError(502, `The email could not be sent: ${data.message || `email service answered ${response.status}`}`);
  }
  return { id: data.messageId };
}

async function sendWithResend(message) {
  let response;
  try {
    response = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...message,
        from: process.env.EMAIL_FROM || DEFAULT_FROM,
        to: [message.to],
        attachments: message.attachments.map(a => ({ filename: a.filename, content: a.content.toString('base64') }))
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

export async function sendScheduleEmail(details) {
  const provider = emailProvider();
  if (!provider) {
    throw new AppError(503, 'Email is not set up on the server yet (set BREVO_API_KEY and BREVO_SENDER, GMAIL_USER and GMAIL_APP_PASSWORD, or RESEND_API_KEY).');
  }
  const message = buildMessage(details);
  const send = { brevo: sendWithBrevo, gmail: sendWithGmail, resend: sendWithResend }[provider];
  const sent = await send(message);
  return { ...sent, provider };
}
