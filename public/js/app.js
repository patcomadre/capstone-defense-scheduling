
import { roomStyle, roomLegend } from './room-colors.js';

const $ = (selector) => document.querySelector(selector);

// "Remember me" keeps the session in localStorage; otherwise it lasts until the tab closes.
let token = localStorage.getItem('cds_token') || sessionStorage.getItem('cds_token');
let user = JSON.parse(localStorage.getItem('cds_user') || sessionStorage.getItem('cds_user') || 'null');

function saveSession(remember) {
  const store = remember ? localStorage : sessionStorage;
  (remember ? sessionStorage : localStorage).removeItem('cds_token');
  (remember ? sessionStorage : localStorage).removeItem('cds_user');
  store.setItem('cds_token', token);
  store.setItem('cds_user', JSON.stringify(user));
}

function clearSession() {
  ['cds_token', 'cds_user'].forEach(key => {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  });
}

const svgIcon = (name, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
let page = 'overview';

// ADMIN ROLE CHECK
function isAdmin() {
  const role = String(user?.role || '').toLowerCase().trim();

  return [
    'admin',
    'administrator',
    'system administrator',
    'coordinator'
  ].includes(role);
}

// API HELPER
async function api(url, options = {}) {
  const response = await fetch('/api' + url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || data.message || `Request failed (${response.status})`);
  }

  return data;
}

// NOTIFICATIONS
function toast(message) {
  const element = $('#toast');

  if (!element) return;

  element.textContent = message;
  element.classList.add('show');

  setTimeout(() => {
    element.classList.remove('show');
  }, 2800);
}

// HTML ESCAPING
function esc(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

// LOGIN AND APP INITIALIZATION
function showApp() {
  if (!token || !user) return;

  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');

  $('#userName').textContent = user.full_name;
  $('#userRole').textContent = user.role;
  $('#sideUser').textContent = user.full_name;

  document.querySelectorAll('.nav[data-page]').forEach(button => {
    button.style.display =
      (!isAdmin() && ['groups', 'rooms', 'panelists'].includes(button.dataset.page)) ||
      (user.role === 'student' && ['availability', 'print'].includes(button.dataset.page))
        ? 'none'
        : '';
  });

  loadPage('overview');
  refreshNotifications();
}

$('#loginForm').addEventListener('submit', async event => {
  event.preventDefault();

  const { email, password } = Object.fromEntries(new FormData(event.target));
  const remember = $('#rememberMe').checked;
  const message = $('#loginMessage');
  const button = event.target.querySelector('button[type="submit"]');

  if (!/^\S+@\S+\.\S+$/.test(email)) {
    $('#loginEmail').setAttribute('aria-invalid', 'true');
    return (message.textContent = 'Enter a valid email address.');
  }
  if (!password) {
    $('#loginPassword').setAttribute('aria-invalid', 'true');
    return (message.textContent = 'Enter your password.');
  }

  button.disabled = true;
  button.querySelector('span').textContent = 'Signing in…';
  try {
    const result = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });

    token = result.token;
    user = result.user;
    saveSession(remember);
    if (remember) localStorage.setItem('cds_remember_email', email);
    else localStorage.removeItem('cds_remember_email');

    message.textContent = '';
    showApp();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
    button.querySelector('span').textContent = 'Sign in';
  }
});

function signOut() {
  clearSession();
  location.reload();
}
$('#logoutBtn').onclick = signOut;
$('#logoutBtn2').onclick = signOut;

document.querySelectorAll('.nav[data-page]').forEach(button => {
  button.onclick = () => loadPage(button.dataset.page);
});

// PAGE NAVIGATION
async function loadPage(selectedPage) {
  page = selectedPage;

  document.querySelectorAll('.nav[data-page]').forEach(button => {
    button.classList.toggle(
      'active',
      button.dataset.page === selectedPage
    );
  });

  $('#pageName').textContent = ({
    overview: 'Overview', schedules: 'Defense Schedules', groups: 'Student Groups',
    availability: 'Availability', rooms: 'Rooms', print: 'Printable Schedule', panelists: 'Panelists'
  })[selectedPage];

  $('#welcomeTitle').textContent = ({
    overview: 'Dashboard overview',
    schedules: 'Defense schedules',
    groups: 'Student groups',
    availability: 'Panelist availability',
    rooms: 'Room management',
    print: 'Printable schedule',
    panelists: 'Panelists'
  })[selectedPage];

  $('#pageHead').classList.toggle('hidden', selectedPage === 'overview');
  closeSidebar();

  const content = $('#content');

  content.innerHTML =
    '<div class="text-slate-500">Loading...</div>';

  try {
    if (selectedPage === 'overview') await overview(content);
    if (selectedPage === 'schedules') await schedules(content);
    if (selectedPage === 'groups') await groups(content);
    if (selectedPage === 'availability') await availability(content);
    if (selectedPage === 'rooms') await rooms(content);
    if (selectedPage === 'print') await printableSchedule(content);
    if (selectedPage === 'panelists') await panelistsPage(content);
  } catch (error) {
    content.innerHTML =
      `<div class="panel text-red-600">${esc(error.message)}</div>`;
  }
}

// DASHBOARD
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const STATUS_INFO = {
  published: { label: 'Published', color: '#5b3ae6' },
  draft: { label: 'Draft', color: '#a78bfa' },
  completed: { label: 'Completed', color: '#22a06b' },
  cancelled: { label: 'Cancelled', color: '#cbd5e1' }
};
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtTime = value => {
  const [h, m] = String(value).split(':').map(Number);
  return `${String(((h + 11) % 12) + 1).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const fmtDay = key => {
  const [y, m, d] = key.split('-').map(Number);
  return `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`;
};
const sortByStart = (a, b) =>
  `${a.defense_date} ${a.start_time}`.localeCompare(`${b.defense_date} ${b.start_time}`);

const dashboard = { defenses: [], month: null, selected: null, holidays: new Map() };

const HERO_ART = `
<svg class="hero-art" viewBox="0 0 560 200" aria-hidden="true">
  <defs>
    <linearGradient id="hbSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ede9fe" stop-opacity="0"/><stop offset="1" stop-color="#ddd6fe"/></linearGradient>
    <linearGradient id="hbWall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e4defc"/></linearGradient>
    <linearGradient id="hbBook" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#5b3ae6"/><stop offset="1" stop-color="#8b6ff4"/></linearGradient>
  </defs>
  <path d="M0 200 C120 160 260 150 560 168 V200Z" fill="url(#hbSky)"/>
  <g opacity=".95">
    <rect x="70" y="62" width="250" height="120" rx="4" fill="url(#hbWall)"/>
    <path d="M60 64 L195 28 L330 64Z" fill="#c9befb"/>
    <rect x="160" y="44" width="70" height="138" rx="3" fill="#f6f3ff"/>
    <path d="M152 46 L195 22 L238 46Z" fill="#b4a5f8"/>
    <g fill="#b9aef5">
      <rect x="84" y="80" width="16" height="18" rx="2"/><rect x="108" y="80" width="16" height="18" rx="2"/><rect x="132" y="80" width="16" height="18" rx="2"/>
      <rect x="244" y="80" width="16" height="18" rx="2"/><rect x="268" y="80" width="16" height="18" rx="2"/><rect x="292" y="80" width="16" height="18" rx="2"/>
      <rect x="84" y="110" width="16" height="18" rx="2"/><rect x="108" y="110" width="16" height="18" rx="2"/><rect x="132" y="110" width="16" height="18" rx="2"/>
      <rect x="244" y="110" width="16" height="18" rx="2"/><rect x="268" y="110" width="16" height="18" rx="2"/><rect x="292" y="110" width="16" height="18" rx="2"/>
      <rect x="84" y="140" width="16" height="18" rx="2"/><rect x="108" y="140" width="16" height="18" rx="2"/><rect x="132" y="140" width="16" height="18" rx="2"/>
      <rect x="244" y="140" width="16" height="18" rx="2"/><rect x="268" y="140" width="16" height="18" rx="2"/><rect x="292" y="140" width="16" height="18" rx="2"/>
      <rect x="172" y="60" width="46" height="14" rx="2"/>
    </g>
    <g fill="#d8d0fb"><rect x="170" y="86" width="8" height="96"/><rect x="191" y="86" width="8" height="96"/><rect x="212" y="86" width="8" height="96"/></g>
    <rect x="182" y="150" width="26" height="32" rx="13" fill="#a493f5"/>
    <rect x="60" y="180" width="280" height="6" rx="3" fill="#cfc5fa"/>
    <g fill="#c4b5fd"><circle cx="46" cy="168" r="16"/><circle cx="30" cy="176" r="11"/><circle cx="350" cy="170" r="14"/><circle cx="366" cy="178" r="10"/></g>
  </g>
  <g>
    <rect x="392" y="150" width="150" height="22" rx="6" fill="url(#hbBook)"/>
    <rect x="530" y="154" width="8" height="14" rx="3" fill="#f3f0ff"/>
    <rect x="400" y="128" width="136" height="22" rx="6" fill="#6d4df2"/>
    <rect x="524" y="132" width="8" height="14" rx="3" fill="#f3f0ff"/>
    <rect x="396" y="108" width="140" height="20" rx="6" fill="#8b6ff4"/>
    <rect x="524" y="112" width="8" height="12" rx="3" fill="#f3f0ff"/>
    <path d="M466 30 L540 58 L466 86 L392 58Z" fill="#3b2a9e"/>
    <path d="M466 30 L540 58 L466 72 L392 58Z" fill="#4c35c4"/>
    <path d="M424 72 V96 C424 104 444 110 466 110 C488 110 508 104 508 96 V72 L466 86Z" fill="#2f2184"/>
    <path d="M536 60 V94" stroke="#f5c451" stroke-width="3" stroke-linecap="round"/>
    <path d="M530 94 h12 l-3 14 h-6z" fill="#f5c451"/>
    <circle cx="466" cy="58" r="4" fill="#f5c451"/>
  </g>
</svg>`;

async function overview(content) {
  const admin = isAdmin();
  const today = todayKey();

  let stats = null;
  let panelists = [];
  if (admin) {
    [stats, dashboard.defenses, panelists] = await Promise.all([api('/overview'), api('/defenses'), api('/panelists')]);
  } else {
    dashboard.defenses = await api('/my-schedule');
  }

  const defenses = dashboard.defenses;
  const active = defenses.filter(d => d.status !== 'cancelled');
  const upcoming = active.filter(d => d.defense_date >= today).sort(sortByStart);

  // Open the calendar on this month, or on the month of the next defense if this month is empty.
  const firstMonth = (upcoming[0]?.defense_date || today).slice(0, 7);
  dashboard.month = active.some(d => d.defense_date.startsWith(today.slice(0, 7))) ? today.slice(0, 7) : firstMonth;
  dashboard.selected = null;

  const cards = admin ? [
    ['Student Groups', stats.groups, 'users', `${new Set(active.map(d => d.group_id)).size} scheduled`, 'violet'],
    ['Panelists', stats.panelists, 'user', `${panelists.filter(p => p.availability_count > 0).length} with availability`, 'blue'],
    ['Active Rooms', stats.rooms, 'door', `${new Set(active.map(d => d.room_id)).size} in use`, 'amber'],
    ['Total Defenses', stats.defenses, 'calendar', `${stats.published} published`, 'violet']
  ] : [
    [user.role === 'panelist' ? 'My Defenses' : 'Published Defenses', defenses.length, 'calendar', `${upcoming.length} upcoming`, 'violet'],
    ['Upcoming', upcoming.length, 'clock', upcoming[0] ? `next: ${fmtDay(upcoming[0].defense_date)}` : 'none yet', 'blue'],
    ['Rooms Used', new Set(defenses.map(d => d.room_id)).size, 'door', 'for your defenses', 'amber'],
    ['Completed', defenses.filter(d => d.status === 'completed').length, 'calendar-check', 'defenses done', 'violet']
  ];

  const actions = admin ? [
    ['calendar-plus', 'Create Schedule', 'create'],
    ['users', 'Manage Panelists', 'panelists'],
    ['user-plus', 'Add Student Group', 'group'],
    ['clock', 'Check Availability', 'availability']
  ] : user.role === 'panelist' ? [
    ['clock', 'Submit Availability', 'availability'],
    ['printer', 'Print My Schedule', 'print'],
    ['calendar-check', 'Add to Calendar', 'ics'],
    ['calendar', 'All Schedules', 'schedules']
  ] : [
    ['calendar', 'All Schedules', 'schedules'],
    ['calendar-check', 'Add to Calendar', 'ics']
  ];

  const firstName = esc(user.full_name);

  content.innerHTML = `
    <section class="hero">
      <div class="hero-text">
        <h1>Welcome back,<br><span>${firstName}!</span> <span class="wave" aria-hidden="true">👋</span></h1>
        <p>Here's the latest overview of your defense scheduling workspace.</p>
      </div>
      ${HERO_ART}
    </section>

    <section class="stat-grid">
      ${cards.map(([label, value, icon, note, tone]) => `
        <article class="stat-card tone-${tone}">
          <span class="stat-icon">${svgIcon(icon)}</span>
          <div class="stat-body">
            <p>${label}</p>
            <b>${value}</b>
          </div>
          <span class="stat-note">${note}</span>
        </article>`).join('')}
    </section>

    <section class="dash-grid">
      <article class="card upcoming-card">
        <header class="card-head">
          <h2>${svgIcon('calendar')}<span id="upcomingTitle">Upcoming Defenses</span></h2>
          <button class="text-link" id="upcomingAll">View All ${svgIcon('arrow-right')}</button>
        </header>
        <div id="upcomingList" class="upcoming-list"></div>
      </article>

      <article class="card cal-card">
        <header class="card-head">
          <h2>${svgIcon('calendar')}<span>Defense Schedule Calendar</span></h2>
          <div class="cal-nav">
            <button class="icon-btn sm" id="calPrev" aria-label="Previous month">${svgIcon('chevron-left')}</button>
            <b id="calMonth"></b>
            <button class="icon-btn sm" id="calNext" aria-label="Next month">${svgIcon('chevron-right')}</button>
          </div>
        </header>
        <div class="cal" id="calendar"></div>
        <p class="cal-legend"><span class="dot"></span> defense &nbsp; <span class="dot holiday"></span> PH holiday <span id="holidayState"></span></p>
      </article>

      <article class="card actions-card">
        <header class="card-head"><h2>${svgIcon('bolt')}<span>Quick Actions</span></h2></header>
        <div class="actions">
          ${actions.map(([icon, label, action]) => `
            <button class="action" data-action="${action}">${svgIcon(icon)}<span>${label}</span></button>`).join('')}
        </div>
      </article>

      <article class="card status-card">
        <header class="card-head"><h2>${svgIcon('calendar')}<span>Defense Status</span></h2></header>
        ${statusDonut(defenses)}
      </article>

      <article class="card banner-card">
        <div class="banner">
          <span class="banner-icon">${svgIcon('calendar-check')}</span>
          <div>
            <h3>${admin ? 'Manage Your Defense Schedules Efficiently' : 'Stay On Top of Your Defenses'}</h3>
            <p>${admin ? 'Organize panelists, rooms, and student groups in one place.' : 'See every published defense with its room and panel.'}</p>
          </div>
          <button class="btn" id="bannerBtn">${admin ? 'Manage Schedules' : 'View Schedules'} ${svgIcon('arrow-right')}</button>
        </div>
      </article>
    </section>
  `;

  renderUpcoming();
  renderCalendar();

  $('#upcomingAll').onclick = () => {
    if (dashboard.selected) {
      dashboard.selected = null;
      renderUpcoming();
      renderCalendar();
    } else {
      loadPage('schedules');
    }
  };
  $('#calPrev').onclick = () => shiftMonth(-1);
  $('#calNext').onclick = () => shiftMonth(1);
  $('#bannerBtn').onclick = () => loadPage('schedules');
  content.querySelectorAll('[data-action]').forEach(button => {
    button.onclick = () => runQuickAction(button.dataset.action);
  });
}

function statusDonut(defenses) {
  const counts = Object.keys(STATUS_INFO).map(status => [status, defenses.filter(d => d.status === status).length]);
  const total = defenses.length;
  const r = 52;
  const circumference = 2 * Math.PI * r;
  let offset = 0;
  const arcs = total ? counts.filter(([, n]) => n).map(([status, n]) => {
    const length = (n / total) * circumference;
    const arc = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${STATUS_INFO[status].color}" stroke-width="18"
      stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}" transform="rotate(-90 70 70)"/>`;
    offset += length;
    return arc;
  }).join('') : '';

  return `
    <div class="donut-wrap">
      <svg class="donut" viewBox="0 0 140 140" role="img" aria-label="${total} defenses by status">
        <circle r="${r}" cx="70" cy="70" fill="none" stroke="#efeafe" stroke-width="18"/>
        ${arcs}
        <text x="70" y="70" text-anchor="middle" class="donut-num">${total}</text>
        <text x="70" y="90" text-anchor="middle" class="donut-label">Total</text>
      </svg>
      <ul class="donut-legend">
        ${counts.map(([status, n]) => `
          <li><span class="dot" style="background:${STATUS_INFO[status].color}"></span>
            <b>${STATUS_INFO[status].label}</b>
            <span>${n} (${total ? ((n / total) * 100).toFixed(1) : '0.0'}%)</span></li>`).join('')}
      </ul>
    </div>`;
}

function renderUpcoming() {
  const box = $('#upcomingList');
  if (!box) return;
  const today = todayKey();
  const list = dashboard.selected
    ? dashboard.defenses.filter(d => d.defense_date === dashboard.selected && d.status !== 'cancelled').sort(sortByStart)
    : dashboard.defenses.filter(d => d.defense_date >= today && d.status !== 'cancelled').sort(sortByStart).slice(0, 4);

  $('#upcomingTitle').textContent = dashboard.selected ? `Defenses on ${fmtDay(dashboard.selected)}` : 'Upcoming Defenses';
  $('#upcomingAll').firstChild.textContent = dashboard.selected ? 'Show upcoming ' : 'View All ';

  box.innerHTML = list.length ? list.map(d => {
    const [, m, day] = d.defense_date.split('-');
    return `
      <div class="up-row room-tinted" style="${roomStyle(d.room_id)}">
        <div class="date-tile"><small>${MONTHS[Number(m) - 1].slice(0, 3).toUpperCase()}</small><b>${Number(day)}</b></div>
        <div class="up-info">
          <small>${fmtTime(d.start_time)} – ${fmtTime(d.end_time)}</small>
          <b>${esc(d.group_name)}</b>
          <span><i class="room-dot"></i>${esc(d.room_name)} · Panel: ${(d.panelists || []).length}</span>
        </div>
        <span class="pill pill-${esc(d.status)}">${esc(STATUS_INFO[d.status]?.label || d.status)}</span>
        <button class="icon-btn sm" data-open-defense="${d.id}" aria-label="Open ${esc(d.group_name)} in Defense Schedules">${svgIcon('dots')}</button>
      </div>`;
  }).join('') : `<p class="empty">${dashboard.selected ? 'No defenses on this day.' : 'No upcoming defenses yet.'}</p>`;

  box.querySelectorAll('[data-open-defense]').forEach(button => {
    button.onclick = () => {
      const defense = dashboard.defenses.find(d => String(d.id) === button.dataset.openDefense);
      scheduleFilter = defense ? defense.group_name : '';
      loadPage('schedules');
    };
  });
}

function shiftMonth(step) {
  const [y, m] = dashboard.month.split('-').map(Number);
  const next = new Date(y, m - 1 + step, 1);
  dashboard.month = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  renderCalendar();
}

async function loadHolidayYear(year) {
  if (dashboard.holidays.has(year)) return dashboard.holidays.get(year);
  try {
    const data = await api(`/holidays?year=${year}`);
    dashboard.holidays.set(year, data.holidays);
    return data.holidays;
  } catch (error) {
    return { error: error.message };
  }
}

async function renderCalendar() {
  const box = $('#calendar');
  if (!box) return;
  const [y, m] = dashboard.month.split('-').map(Number);
  $('#calMonth').textContent = `${MONTHS[m - 1]} ${y}`;

  const counts = {};
  dashboard.defenses.filter(d => d.status !== 'cancelled').forEach(d => {
    counts[d.defense_date] = (counts[d.defense_date] || 0) + 1;
  });

  const draw = holidays => {
    const holidayMap = new Map((Array.isArray(holidays) ? holidays : []).map(h => [h.date, h.name]));
    const firstWeekday = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    const today = todayKey();
    const cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<span class="cal-dow">${d}</span>`);
    for (let i = 0; i < firstWeekday; i++) cells.push('<span></span>');
    for (let day = 1; day <= days; day++) {
      const key = `${dashboard.month}-${String(day).padStart(2, '0')}`;
      const n = counts[key] || 0;
      const holiday = holidayMap.get(key);
      const label = [fmtDay(key), n ? `${n} defense${n > 1 ? 's' : ''}` : '', holiday || ''].filter(Boolean).join(' · ');
      cells.push(`
        <button class="cal-day${key === today ? ' today' : ''}${key === dashboard.selected ? ' selected' : ''}${holiday ? ' holiday' : ''}${n ? ' has' : ''}"
          data-day="${key}" title="${esc(label)}" aria-label="${esc(label)}">
          ${day}${n ? '<i class="dot"></i>' : ''}${holiday ? '<i class="dot holiday"></i>' : ''}
        </button>`);
    }
    box.innerHTML = cells.join('');
    box.querySelectorAll('[data-day]').forEach(button => {
      button.onclick = () => {
        dashboard.selected = dashboard.selected === button.dataset.day ? null : button.dataset.day;
        renderUpcoming();
        renderCalendar();
      };
    });
    $('#holidayState').textContent = holidays?.error ? '(holiday service unavailable)' : '';
  };

  draw(dashboard.holidays.get(y) || []);
  if (!dashboard.holidays.has(y)) {
    const holidays = await loadHolidayYear(y);
    if (dashboard.month.startsWith(String(y))) draw(holidays);
  }
}

async function runQuickAction(action) {
  if (action === 'create') {
    await loadPage('schedules');
    newDefense();
  } else if (action === 'group') {
    await loadPage('groups');
    $('#addGroup')?.click();
  } else if (action === 'ics') {
    downloadIcs();
  } else {
    loadPage(action);
  }
}

async function downloadIcs() {
  try {
    const response = await fetch('/api/my-schedule.ics', { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error('Could not create the calendar file.');
    const url = URL.createObjectURL(await response.blob());
    const link = Object.assign(document.createElement('a'), { href: url, download: 'defense-schedule.ics' });
    link.click();
    URL.revokeObjectURL(url);
    toast('Calendar file downloaded.');
  } catch (error) {
    toast(error.message);
  }
}

// PANELISTS PAGE
async function panelistsPage(content) {
  const rows = await api('/panelists');
  content.innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div>
          <h2>All panelists</h2>
          <p>Panelists without availability cannot be assigned to any defense.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Availability windows</th><th>Defenses</th><th>Action</th></tr></thead>
          <tbody>
            ${rows.map(p => `
              <tr>
                <td class="font-semibold">${esc(p.full_name)}</td>
                <td>${esc(p.email)}</td>
                <td>${p.availability_count ? p.availability_count : '<span class="pill pill-cancelled">None</span>'}</td>
                <td>${p.defense_count}</td>
                <td><button class="btn-light text-xs" data-print-panelist="${p.id}">${svgIcon('printer')} Print schedule</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      ${rows.length ? '' : '<p class="empty">No panelists yet. Panelists can sign up from the login page.</p>'}
    </div>`;

  content.querySelectorAll('[data-print-panelist]').forEach(button => {
    button.onclick = () => {
      printPanelistId = button.dataset.printPanelist;
      loadPage('print');
    };
  });
}

// SHELL: mobile menu, search, notifications, account menu
let scheduleFilter = '';
let printPanelistId = null;

function closeSidebar() {
  document.body.classList.remove('side-open');
}
$('#menuBtn').onclick = () => document.body.classList.add('side-open');
$('#sideClose').onclick = closeSidebar;
$('#sideScrim').onclick = closeSidebar;

$('#topSearch').onsubmit = event => {
  event.preventDefault();
  scheduleFilter = $('#topSearchInput').value.trim();
  loadPage('schedules');
};
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !$('#appView').classList.contains('hidden')) {
    event.preventDefault();
    $('#topSearchInput').focus();
  }
  if (event.key === 'Escape') {
    closePopovers();
    closeSidebar();
  }
});

function closePopovers() {
  [['#bellPanel', '#bellBtn'], ['#avatarPanel', '#avatarBtn']].forEach(([panel, button]) => {
    $(panel).classList.add('hidden');
    $(button).setAttribute('aria-expanded', 'false');
  });
}
function togglePopover(panel, button) {
  const open = $(panel).classList.contains('hidden');
  closePopovers();
  $(panel).classList.toggle('hidden', !open);
  $(button).setAttribute('aria-expanded', String(open));
}
$('#bellBtn').onclick = event => { event.stopPropagation(); togglePopover('#bellPanel', '#bellBtn'); };
$('#avatarBtn').onclick = event => { event.stopPropagation(); togglePopover('#avatarPanel', '#avatarBtn'); };
document.addEventListener('click', event => {
  if (!event.target.closest('.pop-wrap')) closePopovers();
});

// Notifications are computed from real data: drafts to publish (coordinators)
// or defenses in the next 14 days (panelists and students).
async function refreshNotifications() {
  try {
    const today = todayKey();
    const soon = new Date();
    soon.setDate(soon.getDate() + 14);
    const limit = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
    let items;
    let title;
    if (isAdmin()) {
      items = (await api('/defenses')).filter(d => d.status === 'draft').sort(sortByStart);
      title = `${items.length} draft schedule${items.length === 1 ? '' : 's'} waiting to be published`;
    } else {
      items = (await api('/my-schedule')).filter(d => d.defense_date >= today && d.defense_date <= limit).sort(sortByStart);
      title = `${items.length} defense${items.length === 1 ? '' : 's'} in the next 14 days`;
    }
    $('#bellDot').classList.toggle('hidden', !items.length);
    $('#bellPanel').innerHTML = `
      <p class="pop-title">${title}</p>
      ${items.slice(0, 5).map(d => `
        <button class="pop-item" data-pop-defense="${esc(d.group_name)}">
          <b>${esc(d.group_name)}</b><span>${fmtDay(d.defense_date)} · ${fmtTime(d.start_time)} · ${esc(d.room_name)}</span>
        </button>`).join('') || '<p class="empty">Nothing needs your attention.</p>'}`;
    $('#bellPanel').querySelectorAll('[data-pop-defense]').forEach(button => {
      button.onclick = () => {
        scheduleFilter = button.dataset.popDefense;
        closePopovers();
        loadPage('schedules');
      };
    });
  } catch (error) {
    $('#bellPanel').innerHTML = `<p class="empty">${esc(error.message)}</p>`;
  }
}

// DEFENSE SCHEDULE TABLE
function scheduleTable(rows, canManage = false) {
  if (!rows.length) {
    return '<p class="text-slate-500 text-sm">No schedules found.</p>';
  }

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Time</th>
            <th>Group / Project</th>
            <th>Room</th>
            <th>Panelists</th>
            <th>Status</th>
            ${canManage ? '<th>Action</th>' : ''}
          </tr>
        </thead>

        <tbody>
          ${rows.map(defense => `
            <tr class="room-row" style="${roomStyle(defense.room_id)}">
              <td class="nowrap">${esc(fmtDay(defense.defense_date.slice(0, 10)))}</td>

              <td class="nowrap">
                ${fmtTime(defense.start_time)} – ${fmtTime(defense.end_time)}
              </td>

              <td>
                <b>${esc(defense.group_name)}</b>
                <div class="text-slate-500">
                  ${esc(defense.project_title)}
                </div>
              </td>

              <td><span class="room-chip">${esc(defense.room_name || '')}</span></td>

              <td>
                ${(defense.panelists || [])
                  .map(panelist => esc(panelist.name))
                  .join(', ')}
              </td>

              <td><span class="badge badge-${esc(defense.status)}">${esc(defense.status)}</span></td>

              ${canManage ? `
                <td>
                  <div class="flex flex-wrap gap-2">
                    <button
                      class="btn-light text-xs"
                      data-edit-defense="${defense.id}">
                      Edit
                    </button>

                    ${defense.status === 'draft' ? `
                      <button
                        class="btn text-xs"
                        data-publish-defense="${defense.id}">
                        Publish
                      </button>
                      <button
                        class="btn-light text-xs"
                        data-manage-panelists="${defense.id}">
                        Manage panelists
                      </button>
                    ` : ''}

                    <button
                      class="btn-danger text-xs"
                      data-delete-defense="${defense.id}">
                      Delete
                    </button>
                  </div>
                </td>
              ` : ''}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

// DEFENSE SCHEDULES PAGE
async function schedules(content) {
  const allRows = await api('/defenses');
  const query = scheduleFilter.toLowerCase();
  const rows = query
    ? allRows.filter(d => [d.group_name, d.project_title, d.room_name, d.status, d.defense_date,
        ...(d.panelists || []).map(p => p.name)].join(' ').toLowerCase().includes(query))
    : allRows;
  const canManage = isAdmin();

  content.innerHTML = `
    <div class="panel">
      <div class="flex justify-between items-center mb-5">
        <div>
          <h2 class="font-bold text-lg">All defense schedules</h2>
          <p class="text-slate-500 text-sm">
            Drafts are only visible to coordinators. Publish a schedule to show it to students and panelists.
          </p>
        </div>

        ${canManage ? `
          <button class="btn" id="newDefense">
            + Create schedule
          </button>
        ` : ''}
      </div>

      <form class="filter-bar" id="scheduleFilterForm" role="search">
        ${svgIcon('search')}
        <input id="scheduleFilterInput" type="search" value="${esc(scheduleFilter)}" placeholder="Filter by group, project, room, panelist or date" aria-label="Filter schedules">
        ${scheduleFilter ? `<span class="filter-count">${rows.length} of ${allRows.length}</span><button type="button" class="text-link" id="clearFilter">Clear</button>` : ''}
      </form>
      ${scheduleTable(rows, canManage)}
    </div>
  `;

  $('#newDefense')?.addEventListener('click', newDefense);
  $('#scheduleFilterForm').onsubmit = event => {
    event.preventDefault();
    scheduleFilter = $('#scheduleFilterInput').value.trim();
    $('#topSearchInput').value = scheduleFilter;
    loadPage('schedules');
  };
  $('#clearFilter')?.addEventListener('click', () => {
    scheduleFilter = '';
    $('#topSearchInput').value = '';
    loadPage('schedules');
  });

  content.querySelectorAll('[data-publish-defense]').forEach(button => {
    button.addEventListener('click', async () => {
      if (!confirm('Publish this schedule? Students and panelists will be able to see it.')) return;
      button.disabled = true;
      try {
        await api(`/defenses/${button.dataset.publishDefense}/publish`, { method: 'PATCH' });
        toast('Schedule published.');
        refreshNotifications();
        await loadPage('schedules');
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    });
  });

  content.querySelectorAll('[data-manage-panelists]').forEach(button => {
    button.addEventListener('click', () => {
      const defense = rows.find(
        item => String(item.id) === button.dataset.managePanelists
      );

      manageDraftPanelists(defense);
    });
  });

  content.querySelectorAll('[data-edit-defense]').forEach(button => {
    button.addEventListener('click', () => {
      const defense = rows.find(
        item => String(item.id) === button.dataset.editDefense
      );

      editDefense(defense);
    });
  });

  content.querySelectorAll('[data-delete-defense]').forEach(button => {
    button.addEventListener('click', () => {
      deleteDefenseSchedule(button.dataset.deleteDefense);
    });
  });
}

// EDIT DEFENSE SCHEDULE
async function editDefense(defense) {
  if (!defense) return;

  try {
    const [groupsList, roomsList] = await Promise.all([
      api('/groups'),
      api('/rooms')
    ]);

    const modal = document.createElement('div');

    modal.className =
      'modal-backdrop fixed inset-0 z-20 grid place-items-center p-4';

    modal.innerHTML = `
      <form
        id="editDefenseForm"
        class="modal-card bg-white rounded-2xl p-6 w-full max-w-xl max-h-[90vh] overflow-auto">

        <div class="flex justify-between mb-5">
          <h2 class="text-xl font-bold">Edit defense schedule</h2>
          <button type="button" id="closeEditModal">✕</button>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <label class="text-sm">
            Student group
            <select name="group_id" class="field mt-1" required>
              ${groupsList.map(item => `
                <option
                  value="${item.id}"
                  ${Number(item.id) === Number(defense.group_id) ? 'selected' : ''}>
                  ${esc(item.group_name)}
                </option>
              `).join('')}
            </select>
          </label>

          <label class="text-sm">
            Room
            <select name="room_id" class="field mt-1" required>
              ${roomsList.map(item => `
                <option
                  value="${item.id}"
                  ${Number(item.id) === Number(defense.room_id) ? 'selected' : ''}>
                  ${esc(item.name)}
                </option>
              `).join('')}
            </select>
          </label>

          <label class="text-sm">
            Date
            <input
              name="defense_date"
              type="date"
              value="${esc(defense.defense_date?.slice(0, 10))}"
              required
              class="field mt-1">
          </label>

          <label class="text-sm">
            Start time
            <input
              name="start_time"
              type="time"
              value="${esc(defense.start_time?.slice(0, 5))}"
              required
              class="field mt-1">
          </label>

          <label class="text-sm">
            End time
            <input
              name="end_time"
              type="time"
              value="${esc(defense.end_time?.slice(0, 5))}"
              required
              class="field mt-1">
          </label>
        </div>

        <label class="block text-sm mt-4">
          Notes
          <textarea name="notes" class="field mt-1">${esc(defense.notes || '')}</textarea>
        </label>

        <p id="editDefenseError" class="text-red-600 text-sm mt-3"></p>

        <button class="btn w-full mt-5" id="saveEditDefense">
          Save changes
        </button>
      </form>
    `;

    document.body.append(modal);

    const form = modal.querySelector('#editDefenseForm');
    const errorBox = modal.querySelector('#editDefenseError');
    const saveButton = modal.querySelector('#saveEditDefense');

    modal.querySelector('#closeEditModal').onclick = () => modal.remove();

    form.onsubmit = async event => {
      event.preventDefault();

      const data = Object.fromEntries(new FormData(form));

      data.group_id = Number(data.group_id);
      data.room_id = Number(data.room_id);

      if (data.end_time <= data.start_time) {
        errorBox.textContent =
          'End time must be later than start time.';
        return;
      }

      saveButton.disabled = true;
      saveButton.textContent = 'Saving...';

      try {
        await api(`/defenses/${defense.id}`, {
          method: 'PATCH',
          body: JSON.stringify(data)
        });

        modal.remove();

        toast('Defense schedule updated successfully.');

        await loadPage('schedules');
      } catch (error) {
        errorBox.textContent = error.message;
        saveButton.disabled = false;
        saveButton.textContent = 'Save changes';
      }
    };
  } catch (error) {
    toast(error.message);
  }
}

// DELETE DEFENSE SCHEDULE
async function deleteDefenseSchedule(id) {
  const confirmed = confirm(
    'Are you sure you want to delete this defense schedule? This action cannot be undone.'
  );

  if (!confirmed) return;

  try {
    await api(`/defenses/${id}`, {
      method: 'DELETE'
    });

    toast('Defense schedule deleted successfully.');

    await loadPage('schedules');
  } catch (error) {
    toast(error.message);
  }
}

// MANAGE PANELISTS IN EXISTING DRAFT
async function manageDraftPanelists(defense) {
  if (!defense) return;

  const date = defense.defense_date?.slice(0, 10);
  const start = defense.start_time?.slice(0, 5);
  const end = defense.end_time?.slice(0, 5);

  try {
    const [panelists, suggestions] = await Promise.all([
      api('/panelists'),
      api(
        `/panelist-suggestions?defense_date=${encodeURIComponent(date)}` +
        `&start_time=${encodeURIComponent(start)}` +
        `&end_time=${encodeURIComponent(end)}` +
        `&exclude_id=${defense.id}`
      )
    ]);

    const current = new Set(
      (defense.panelists || []).map(item => Number(item.id))
    );

    const available = new Set([
      ...current,
      ...suggestions.panelists.map(item => Number(item.id))
    ]);

    const modal = document.createElement('div');

    modal.className =
      'modal-backdrop fixed inset-0 z-20 grid place-items-center p-4';

    modal.innerHTML = `
      <form
        id="managePanelistForm"
        class="modal-card bg-white rounded-2xl p-6 w-full max-w-xl max-h-[90vh] overflow-auto">

        <div class="flex justify-between mb-4">
          <h2 class="text-xl font-bold">Manage draft panelists</h2>
          <button type="button" id="closeManagePanelists">✕</button>
        </div>

        <p class="text-sm text-slate-600 mb-2">
          ${esc(date)} · ${esc(start)}–${esc(end)}
        </p>

        <p class="text-xs text-slate-500 mb-4">
          Currently assigned panelists are checked. Panelists whose submitted
          availability does not cover this slot, or who have another defense
          at this time, are disabled.
        </p>

        <div class="grid grid-cols-2 gap-3">
          ${panelists.map(panelist => `
            <label class="text-sm ${
              available.has(Number(panelist.id))
                ? ''
                : 'text-slate-400'
            }">

              <input
                type="checkbox"
                name="panelist_ids"
                value="${panelist.id}"
                class="mr-2"
                ${current.has(Number(panelist.id)) ? 'checked' : ''}
                ${available.has(Number(panelist.id)) ? '' : 'disabled'}
              >

              ${esc(panelist.full_name)}

              ${available.has(Number(panelist.id))
                ? ''
                : ' (not available)'}

            </label>
          `).join('')}
        </div>

        <p id="managePanelistError" class="text-sm text-red-600 mt-3"></p>

        <button class="btn w-full mt-5">
          Save panelist changes
        </button>
      </form>
    `;

    document.body.append(modal);

    modal.querySelector('#closeManagePanelists').onclick = () => {
      modal.remove();
    };

    modal.querySelector('#managePanelistForm').onsubmit =
      async event => {
        event.preventDefault();

        const panelist_ids = [
          ...event.currentTarget.querySelectorAll(
            'input[name="panelist_ids"]:checked'
          )
        ].map(input => Number(input.value));

        try {
          await api(`/defenses/${defense.id}/panelists`, {
            method: 'PATCH',
            body: JSON.stringify({ panelist_ids })
          });

          modal.remove();

          toast('Draft panelists updated.');

          loadPage('schedules');
        } catch (error) {
          modal.querySelector('#managePanelistError').textContent =
            error.message;
        }
      };

  } catch (error) {
    toast(error.message);
  }
}

// CREATE DEFENSE SCHEDULE
async function newDefense() {
  const [groupsList, roomsList] = await Promise.all([
    api('/groups'),
    api('/rooms')
  ]);

  if (!groupsList.length || !roomsList.length) {
    return toast('Add at least one student group and one room first.');
  }

  const modal = document.createElement('div');

  modal.className =
    'modal-backdrop fixed inset-0 z-20 grid place-items-center p-4';

  modal.innerHTML = `
    <form
      id="defenseForm"
      class="modal-card bg-white rounded-2xl p-6 w-full max-w-xl max-h-[90vh] overflow-auto">

      <div class="flex justify-between mb-5">
        <h2 class="text-xl font-bold">Create defense schedule</h2>
        <button type="button" id="closeModal">✕</button>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <label class="text-sm">
          Student group
          <select name="group_id" class="field mt-1" required>
            ${groupsList.map(item => `
              <option value="${item.id}">
                ${esc(item.group_name)}
              </option>
            `).join('')}
          </select>
        </label>

        <label class="text-sm">
          Room
          <select name="room_id" class="field mt-1" required>
            ${roomsList.map(item => `
              <option value="${item.id}">
                ${esc(item.name)}
              </option>
            `).join('')}
          </select>
        </label>

        <label class="text-sm">
          Date
          <input name="defense_date" type="date" required class="field mt-1">
        </label>

        <label class="text-sm">
          Start time
          <input name="start_time" type="time" required class="field mt-1">
        </label>

        <label class="text-sm">
          End time
          <input name="end_time" type="time" required class="field mt-1">
        </label>
      </div>

      <div class="mt-4 rounded-xl border border-indigo-100 bg-indigo-50 p-4">
        <p class="font-semibold text-sm text-indigo-900">
          Automatic panelist assignment
        </p>

        <p class="text-sm text-indigo-800 mt-1">
          The system picks the panel automatically: only panelists whose
          submitted availability covers the whole slot and who have no other
          defense at that time are eligible. The least busy ones are chosen.
          Public holidays are blocked.
        </p>

        <p id="assignmentPreview" class="text-xs text-indigo-700 mt-2">
          Select a date and time to check how many panelists are free.
        </p>
      </div>

      <label class="block text-sm mt-4">
        Notes
        <textarea name="notes" class="field mt-1"></textarea>
      </label>

      <button class="btn w-full mt-5" id="saveDefenseButton">
        Save schedule and automatically assign panelists
      </button>

      <p id="formError" class="text-red-600 text-sm mt-3"></p>
    </form>
  `;

  document.body.append(modal);

  const form = modal.querySelector('#defenseForm');
  const preview = modal.querySelector('#assignmentPreview');
  const errorBox = modal.querySelector('#formError');
  const saveButton = modal.querySelector('#saveDefenseButton');

  modal.querySelector('#closeModal').onclick = () => modal.remove();

  let suggestionTimer;
  let suggestionRequest = 0;

  async function refreshSuggestions() {
    const requestId = ++suggestionRequest;
    const formData = new FormData(form);

    const date = formData.get('defense_date');
    const start = formData.get('start_time');
    const end = formData.get('end_time');

    if (!date || !start || !end || end <= start) {
      preview.textContent =
        'Select a valid date, start time, and end time.';
      return;
    }

    preview.textContent = 'Checking panelist conflicts…';

    try {
      const suggestions = await api(
        `/panelist-suggestions?defense_date=${encodeURIComponent(date)}` +
        `&start_time=${encodeURIComponent(start)}` +
        `&end_time=${encodeURIComponent(end)}`
      );

      if (requestId !== suggestionRequest) return;

      const free = suggestions.panelists;
      preview.textContent = free.length >= suggestions.panel_size
        ? `${free.length} panelist(s) are available; ${suggestions.panel_size} will be assigned: ${free.slice(0, 6).map(p => p.full_name).join(', ')}${free.length > 6 ? '…' : ''}`
        : `Only ${free.length} panelist(s) are available, but ${suggestions.panel_size} are needed. Choose another time.`;

    } catch (error) {
      if (requestId === suggestionRequest) {
        preview.textContent = error.message;
      }
    }
  }

  ['defense_date', 'start_time', 'end_time'].forEach(name => {
    form.elements[name].addEventListener('change', () => {
      clearTimeout(suggestionTimer);
      suggestionTimer = setTimeout(refreshSuggestions, 200);
    });
  });

  form.onsubmit = async event => {
    event.preventDefault();

    errorBox.textContent = '';

    const formData = new FormData(form);
    const data = Object.fromEntries(formData);

    data.group_id = Number(data.group_id);
    data.room_id = Number(data.room_id);

    if (
      !data.defense_date ||
      !data.start_time ||
      !data.end_time ||
      data.end_time <= data.start_time
    ) {
      errorBox.textContent =
        'Please select a valid date and ensure the end time is later than the start time.';
      return;
    }

    saveButton.disabled = true;
    saveButton.textContent =
      'Creating schedule and assigning panelists…';

    try {
      const result = await api('/defenses', {
        method: 'POST',
        body: JSON.stringify(data)
      });

      modal.remove();

      toast(
        `Draft saved. Panel: ${(result.assigned_panelist_names || []).join(', ')}.` +
        (result.warning ? ` ${result.warning}` : '')
      );

      await loadPage('schedules');

    } catch (error) {
      errorBox.textContent = error.message;

      saveButton.disabled = false;
      saveButton.textContent =
        'Save schedule and automatically assign panelists';
    }
  };
}

// STUDENT GROUPS
async function groups(content) {
  const rows = await api('/groups');

  content.innerHTML = `
    <div class="panel">
      <div class="flex justify-between mb-5">
        <h2 class="font-bold text-lg">Student groups</h2>
        <button class="btn" id="addGroup">+ Add group</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>Project title</th>
              <th>Adviser</th>
              <th>Students</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(item => `
              <tr>
                <td class="font-semibold">${esc(item.group_name)}</td>
                <td>${esc(item.project_title)}</td>
                <td>${esc(item.adviser)}</td>
                <td>${esc(item.student_names)}</td>
                <td>
                  <div class="flex flex-wrap gap-2">
                    <button class="btn-light text-xs" data-edit-group="${item.id}">Edit</button>
                    <button class="btn-danger text-xs" data-delete-group="${item.id}">Delete</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${rows.length ? '' : '<p class="text-slate-500 text-sm mt-3">No student groups found.</p>'}
    </div>
  `;

  $('#addGroup').onclick = () => {
    simpleForm('Add student group', [
      ['group_name', 'Group name'],
      ['project_title', 'Project title'],
      ['adviser', 'Adviser'],
      ['student_names', 'Student names']
    ], async data => {
      await api('/groups', {
        method: 'POST',
        body: JSON.stringify(data)
      });
      await loadPage('groups');
    });
  };

  content.querySelectorAll('[data-edit-group]').forEach(button => {
    button.onclick = () => {
      const item = rows.find(row => String(row.id) === button.dataset.editGroup);
      if (!item) return;

      simpleForm('Edit student group', [
        ['group_name', 'Group name'],
        ['project_title', 'Project title'],
        ['adviser', 'Adviser'],
        ['student_names', 'Student names']
      ], async data => {
        await api(`/groups/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify(data)
        });
        await loadPage('groups');
      }, item);
    };
  });

  content.querySelectorAll('[data-delete-group]').forEach(button => {
    button.onclick = () => deleteGroup(button.dataset.deleteGroup);
  });
}

async function deleteGroup(id) {
  if (!confirm('Delete this student group? This action cannot be undone.')) return;

  try {
    await api(`/groups/${id}`, { method: 'DELETE' });
    toast('Student group deleted successfully.');
    await loadPage('groups');
  } catch (error) {
    toast(error.message);
  }
}

// ROOMS
async function rooms(content) {
  const rows = await api('/rooms');

  content.innerHTML = `
    <div class="panel">
      <div class="flex justify-between mb-5">
        <h2 class="font-bold text-lg">Available rooms</h2>
        <button class="btn" id="addRoom">+ Add room</button>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Room</th>
              <th>Location</th>
              <th>Capacity</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(item => `
              <tr>
                <td class="font-semibold">${esc(item.name)}</td>
                <td>${esc(item.location)}</td>
                <td>${esc(item.capacity)}</td>
                <td>
                  <div class="flex flex-wrap gap-2">
                    <button class="btn-light text-xs" data-edit-room="${item.id}">Edit</button>
                    <button class="btn-danger text-xs" data-delete-room="${item.id}">Delete</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${rows.length ? '' : '<p class="text-slate-500 text-sm mt-3">No rooms found.</p>'}
    </div>
  `;

  $('#addRoom').onclick = () => {
    simpleForm('Add room', [
      ['name', 'Room name'],
      ['location', 'Location'],
      ['capacity', 'Capacity', 'number']
    ], async data => {
      data.capacity = Number(data.capacity);
      await api('/rooms', {
        method: 'POST',
        body: JSON.stringify(data)
      });
      await loadPage('rooms');
    });
  };

  content.querySelectorAll('[data-edit-room]').forEach(button => {
    button.onclick = () => {
      const item = rows.find(row => String(row.id) === button.dataset.editRoom);
      if (!item) return;

      simpleForm('Edit room', [
        ['name', 'Room name'],
        ['location', 'Location'],
        ['capacity', 'Capacity', 'number']
      ], async data => {
        data.capacity = Number(data.capacity);
        await api(`/rooms/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify(data)
        });
        await loadPage('rooms');
      }, item);
    };
  });

  content.querySelectorAll('[data-delete-room]').forEach(button => {
    button.onclick = () => deleteRoom(button.dataset.deleteRoom);
  });
}

async function deleteRoom(id) {
  if (!confirm('Delete this room? This action cannot be undone.')) return;

  try {
    await api(`/rooms/${id}`, { method: 'DELETE' });
    toast('Room deleted successfully.');
    await loadPage('rooms');
  } catch (error) {
    toast(error.message);
  }
}

// REUSABLE FORM
function simpleForm(title, fields, save, initialData = {}) {
  const modal = document.createElement('div');

  modal.className =
    'modal-backdrop fixed inset-0 z-20 grid place-items-center p-4';

  modal.innerHTML = `
    <form class="modal-card bg-white rounded-2xl p-6 w-full max-w-md">

      <h2 class="text-xl font-bold mb-4">${esc(title)}</h2>

      ${fields.map(field => `
        <label class="block text-sm mb-3">
          ${esc(field[1])}

          <input
            class="field mt-1"
            name="${field[0]}"
            type="${field[2] || 'text'}"
            value="${esc(initialData[field[0]] ?? '')}"
            required
          >
        </label>
      `).join('')}

      <div class="flex gap-2">
        <button
          type="button"
          class="btn-light flex-1"
          id="cancel">
          Cancel
        </button>

        <button class="btn flex-1">Save</button>
      </div>

      <p class="text-red-600 text-sm mt-2" id="err"></p>

    </form>
  `;

  document.body.append(modal);

  modal.querySelector('#cancel').onclick = () => modal.remove();

  modal.querySelector('form').onsubmit = async event => {
    event.preventDefault();

    const submitButton = event.target.querySelector('button[type="submit"], button:not([type])');
    const originalLabel = submitButton?.textContent || 'Save';

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Saving...';
    }

    try {
      await save(Object.fromEntries(new FormData(event.target)));
      modal.remove();
      toast('Saved successfully.');
    } catch (error) {
      modal.querySelector('#err').textContent = error.message;

      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = originalLabel;
      }
    }
  };
}

// DELETE AVAILABILITY RECORD
async function deleteAvailabilityRecord(id) {
  const confirmed = confirm(
    'Are you sure you want to delete this panelist availability record?'
  );

  if (!confirmed) return;

  try {
    await api(`/availability/${id}`, {
      method: 'DELETE'
    });

    toast('Availability record deleted successfully.');

    await loadPage('availability');
  } catch (error) {
    toast(error.message);
  }
}

// PANELIST AVAILABILITY
async function availability(content) {
  if (user.role === 'panelist') {
    const rows = await api('/availability');

    content.innerHTML = `
      <div class="grid lg:grid-cols-2 gap-5">

        <div class="panel">
          <h2 class="font-bold text-lg mb-4">
            Submit availability
          </h2>

          <form id="availForm" class="space-y-3">

            <label class="block text-sm">
              Date
              <input
                class="field mt-1"
                type="date"
                name="available_date"
                required
              >
            </label>

            <label class="block text-sm">
              Start time
              <input
                class="field mt-1"
                type="time"
                name="start_time"
                required
              >
            </label>

            <label class="block text-sm">
              End time
              <input
                class="field mt-1"
                type="time"
                name="end_time"
                required
              >
            </label>

            <button class="btn w-full">
              Save availability
            </button>

          </form>
        </div>

        <div class="panel">
          <h2 class="font-bold text-lg mb-4">My availability</h2>

          ${rows.length ? rows.map(item => `
            <div class="border-b py-3 text-sm flex justify-between items-center gap-3">
              <span>
                ${fmtDay(item.available_date.slice(0, 10))}
                · ${fmtTime(item.start_time)} – ${fmtTime(item.end_time)}
              </span>

              <button
                class="btn-danger text-xs"
                data-delete-availability="${item.id}">
                Delete
              </button>
            </div>
          `).join('') : `
            <p class="text-slate-500 text-sm">
              No availability submitted.
            </p>
          `}
        </div>

      </div>
    `;

    content.querySelectorAll('[data-delete-availability]').forEach(button => {
      button.addEventListener('click', () => {
        deleteAvailabilityRecord(button.dataset.deleteAvailability);
      });
    });

    $('#availForm').onsubmit = async event => {
      event.preventDefault();

      const data = Object.fromEntries(new FormData(event.target));

      if (data.end_time <= data.start_time) {
        return toast('End time must be later than start time.');
      }

      try {
        await api('/availability', {
          method: 'POST',
          body: JSON.stringify(data)
        });

        toast('Availability saved.');

        loadPage('availability');

      } catch (error) {
        toast(error.message);
      }
    };

  } else {
    const [rows, panelists] = await Promise.all([
      api('/availability'),
      api('/panelists')
    ]);

    content.innerHTML = `
      <div class="panel mb-5">

        <h2 class="font-bold text-lg mb-4">
          Manage panelist availability
        </h2>

        <p class="text-sm text-slate-500 mb-4">
          Admin can record confirmed availability for testing
          and scheduling. The system will automatically suggest
          panelists who match the selected defense date and time.
        </p>

        <form
          id="adminAvailForm"
          class="grid md:grid-cols-2 xl:grid-cols-5 gap-3 items-end">

          <label class="text-sm">
            Panelist

            <select class="field mt-1" name="panelist_id" required>
              ${panelists.map(item => `
                <option value="${item.id}">
                  ${esc(item.full_name)}
                </option>
              `).join('')}
            </select>
          </label>

          <label class="text-sm">
            Date
            <input
              class="field mt-1"
              type="date"
              name="available_date"
              required
            >
          </label>

          <label class="text-sm">
            Start time
            <input
              class="field mt-1"
              type="time"
              name="start_time"
              required
            >
          </label>

          <label class="text-sm">
            End time
            <input
              class="field mt-1"
              type="time"
              name="end_time"
              required
            >
          </label>

          <button class="btn">Save availability</button>

        </form>

        <p id="adminAvailError" class="text-red-600 text-sm mt-2"></p>

      </div>

      <div class="panel">

        <h2 class="font-bold text-lg mb-4">
          Panelist availability overview
        </h2>

        ${rows.length ? `
          <label class="filter-bar">
            ${svgIcon('search')}
            <input
              id="availFilter"
              type="search"
              aria-label="Filter availability"
              placeholder="Filter by panelist name or date (e.g. Santos, Jan 20)"
            >
          </label>
          <p id="availCount" class="text-sm text-slate-500 mb-2">
            Showing ${rows.length} of ${rows.length} windows
          </p>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Panelist</th>
                  <th>Date</th>
                  <th>Available time</th>
                  <th>Action</th>
                </tr>
              </thead>

              <tbody>
                ${rows.map(item => `
                  <tr data-avail-row="${esc(`${item.full_name} ${fmtDay(item.available_date.slice(0, 10))}`.toLowerCase())}">
                    <td>${esc(item.full_name)}</td>
                    <td class="nowrap">${fmtDay(item.available_date.slice(0, 10))}</td>
                    <td class="nowrap">${fmtTime(item.start_time)} – ${fmtTime(item.end_time)}</td>
                    <td>
                      <button
                        class="btn-danger text-xs"
                        data-delete-availability="${item.id}">
                        Delete
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <p class="text-slate-500 text-sm">
            No availability recorded yet.
          </p>
        `}

      </div>
    `;

    content.querySelectorAll('[data-delete-availability]').forEach(button => {
      button.addEventListener('click', () => {
        deleteAvailabilityRecord(button.dataset.deleteAvailability);
      });
    });

    // With 270+ windows the table is long, so the coordinator can filter it
    // by panelist name or date instead of scrolling.
    const availFilter = $('#availFilter');
    if (availFilter) {
      const tableRows = [...content.querySelectorAll('[data-avail-row]')];
      const tokens = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      // Words match the start of a name or month ("tol" finds Tolentino);
      // numbers must match exactly, so "20" finds Jan 20 but not 2027.
      const wordMatches = (word, rowTokens) => /^\d+$/.test(word)
        ? rowTokens.includes(word)
        : rowTokens.some(token => token.startsWith(word));
      tableRows.forEach(row => { row.tokens = tokens(row.dataset.availRow); });
      availFilter.addEventListener('input', () => {
        const words = tokens(availFilter.value);
        let shown = 0;
        tableRows.forEach(row => {
          const match = words.every(word => wordMatches(word, row.tokens));
          row.hidden = !match;
          if (match) shown++;
        });
        $('#availCount').textContent = `Showing ${shown} of ${tableRows.length} windows`;
      });
    }

    $('#adminAvailForm').onsubmit = async event => {
      event.preventDefault();

      const data = Object.fromEntries(new FormData(event.target));

      if (data.end_time <= data.start_time) {
        $('#adminAvailError').textContent =
          'End time must be later than start time.';
        return;
      }

      data.panelist_id = Number(data.panelist_id);

      try {
        await api('/availability', {
          method: 'POST',
          body: JSON.stringify(data)
        });

        toast('Panelist availability saved.');

        loadPage('availability');

      } catch (error) {
        $('#adminAvailError').textContent = error.message;
      }
    };
  }
}

// PRINTABLE SCHEDULE PER PANELIST
// The printable schedule shows published defenses only, so the dropdown counts
// published and draft defenses separately instead of one total.
function panelistCountLabel(p) {
  const published = `${p.published_count} published`;
  return p.draft_count ? `${published}, ${p.draft_count} draft` : published;
}

async function printableSchedule(content) {
  let panelistOptions = '';
  if (isAdmin()) {
    const panelists = await api('/panelists');
    panelistOptions = `
      <label class="text-sm block max-w-sm no-print">
        Panelist
        <select id="printPanelist" class="field mt-1">
          ${panelists.map(p => `<option value="${p.id}" ${String(p.id) === String(printPanelistId) ? 'selected' : ''}>${esc(p.full_name)} (${panelistCountLabel(p)})</option>`).join('')}
        </select>
      </label>`;
  }

  content.innerHTML = `
    <div class="panel">
      <div class="flex flex-wrap gap-3 items-end justify-between no-print mb-5">
        ${panelistOptions}
        <div class="flex gap-2">
          <button class="btn" id="printBtn">⎙ Print</button>
          <button class="btn-light" id="pdfBtn">⇩ Download PDF</button>
          ${isAdmin() ? '' : '<button class="btn-light" id="icsBtn">Add to calendar (.ics)</button>'}
          ${isAdmin() ? '' : '<button class="btn-light" id="emailBtn">✉ Send to my email</button>'}
        </div>
      </div>
      <div id="printArea" class="text-slate-500">Loading…</div>
    </div>`;

  async function render() {
    const area = $('#printArea');
    area.textContent = 'Loading…';
    try {
      let name = user.full_name;
      let defenses;
      if (isAdmin()) {
        const data = await api(`/panelists/${$('#printPanelist').value}/schedule`);
        name = data.panelist.full_name;
        defenses = data.defenses;
      } else {
        defenses = await api('/my-schedule');
      }
      area.innerHTML = `
        <div class="print-sheet">
          <p class="text-xs tracking-widest text-slate-500 font-bold">CAPSTONE DEFENSE SCHEDULE</p>
          <h2 class="text-2xl font-bold text-slate-900 mt-1">${esc(name)}</h2>
          <p class="text-sm text-slate-500 mb-4">Published schedules only · printed ${fmtDay(todayKey())}</p>
          ${defenses.length ? `
            <div class="room-legend" aria-label="Room colours">
              ${roomLegend(defenses).map(r => `<span><i style="background:${r.main}"></i>${esc(r.name)}</span>`).join('')}
            </div>
            <table>
              <thead><tr><th>Date</th><th>Time</th><th>Group / Project</th><th>Room</th><th>Panel</th></tr></thead>
              <tbody>${defenses.map(d => `
                <tr class="room-row" style="${roomStyle(d.room_id)}">
                  <td class="nowrap">${fmtDay(String(d.defense_date).slice(0, 10))}</td>
                  <td class="nowrap">${fmtTime(d.start_time)} – ${fmtTime(d.end_time)}</td>
                  <td><b>${esc(d.group_name)}</b><div class="text-slate-500">${esc(d.project_title)}</div></td>
                  <td><span class="room-chip">${esc(d.room_name)}</span></td>
                  <td>${(d.panelists || []).map(p => esc(p.name)).join(', ')}</td>
                </tr>`).join('')}</tbody>
            </table>
            <p class="text-sm mt-4">Total defenses: <b>${defenses.length}</b></p>`
          : '<p class="text-sm">No published defenses yet.</p>'}
        </div>`;
    } catch (error) {
      area.innerHTML = `<p class="text-red-600">${esc(error.message)}</p>`;
    }
  }

  $('#printPanelist')?.addEventListener('change', render);
  $('#printBtn').onclick = () => window.print();
  $('#pdfBtn').addEventListener('click', async () => {
    const url = isAdmin() ? `/api/panelists/${$('#printPanelist').value}/schedule.pdf` : '/api/my-schedule.pdf';
    try {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('Could not create the PDF.');
      const link = Object.assign(document.createElement('a'), {
        href: URL.createObjectURL(await response.blob()), download: 'defense-schedule.pdf'
      });
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) {
      toast(error.message);
    }
  });
  $('#emailBtn')?.addEventListener('click', async () => {
    const button = $('#emailBtn');
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      const result = await api('/my-schedule/email', { method: 'POST' });
      toast(result.message);
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
      button.textContent = '✉ Send to my email';
    }
  });
  $('#icsBtn')?.addEventListener('click', async () => {
    try {
      const response = await fetch('/api/my-schedule.ics', { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('Could not create the calendar file.');
      const url = URL.createObjectURL(await response.blob());
      const link = Object.assign(document.createElement('a'), { href: url, download: 'defense-schedule.ics' });
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast(error.message);
    }
  });
  await render();
}

// REGISTRATION
function showAuthForm(mode) {
  const register = mode === 'register';
  $('#loginForm').classList.toggle('hidden', register);
  $('#registerForm').classList.toggle('hidden', !register);
  $('#authTitle').textContent = register ? 'Create an account' : 'Defense Scheduler';
  $('#authSub').textContent = register
    ? 'Panelists and students can sign up here.'
    : 'Sign in to manage defense schedules and availability.';
  (register ? $('#regName') : $('#loginEmail')).focus();
}
$('#showRegister').onclick = () => showAuthForm('register');
$('#showLogin').onclick = () => showAuthForm('login');

document.querySelectorAll('[data-toggle-password]').forEach(button => {
  button.onclick = () => {
    const input = document.getElementById(button.dataset.togglePassword);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(show));
    button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  };
});

$('#forgotPassword').onclick = () => $('#forgotNote').classList.toggle('hidden');

document.querySelectorAll('.auth-input').forEach(input => {
  input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
});

const rememberedEmail = localStorage.getItem('cds_remember_email');
if (rememberedEmail) {
  $('#loginEmail').value = rememberedEmail;
  $('#rememberMe').checked = true;
}

$('#registerForm').addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('#registerMessage');
  const data = Object.fromEntries(new FormData(event.target));

  // Same rules as the server, checked first for faster feedback.
  if (!data.full_name.trim()) return (message.textContent = 'Full name is required.');
  if (!/^\S+@\S+\.\S+$/.test(data.email)) return (message.textContent = 'Enter a valid email address.');
  if (data.password.length < 8 || !/[A-Za-z]/.test(data.password) || !/\d/.test(data.password)) {
    return (message.textContent = 'Password must be at least 8 characters with a letter and a number.');
  }

  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  message.textContent = '';
  try {
    const result = await api('/auth/register', { method: 'POST', body: JSON.stringify(data) });
    token = result.token;
    user = result.user;
    saveSession(false);
    showApp();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

// RESTORE EXISTING SESSION
if (token && user) {
  showApp();
}
