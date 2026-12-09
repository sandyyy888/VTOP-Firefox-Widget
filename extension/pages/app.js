import '../src/compat.js';
import { getAll, saveSettings, toggleMark, send } from '../src/store.js';
import { h, icon, applyTheme, assignmentItem, classItem, explainError } from '../src/ui.js';
import {
  allAssignments, assignmentBucket, attendanceRows, attendanceAlerts, upcomingExams, pastExams,
  examDateTime, daySchedule, currentClassIndex, pendingAssignments,
} from '../src/model.js';
import { formatDate, relativeDays, daysUntil, isoDate, fromIso, timeAgo, minutesOf, to12h, DAY_SHORT, DAY_NAMES } from '../src/util.js';

const params = new URLSearchParams(location.search);
const EXAM_APP = params.get('app') === 'exams';

const VIEWS = [
  ['overview', 'Overview', 'home'],
  ['assignments', 'Assignments', 'clipboard'],
  ['attendance', 'Attendance', 'pie'],
  ['exams', 'Exam Schedule', 'award'],
  ['timetable', 'Timetable', 'grid'],
  ['calendar', 'Academic Calendar', 'calendar'],
  ['settings', 'Settings', 'settings'],
];
const HIDDEN_VIEWS = { setup: 'Setup' };

const state = {
  settings: {},
  data: {},
  sync: {},
  marks: {},
  ui: { daFilter: 'pending', daGroup: 'date', calMonth: null, ping: null, pinging: false, showPast: false },
};

const $ = (id) => document.getElementById(id);

function currentView() {
  if (EXAM_APP) return 'exams';
  const v = location.hash.replace('#', '');
  return VIEWS.some(([k]) => k === v) || HIDDEN_VIEWS[v] ? v : 'overview';
}

// ------------------------------------------------------------------ toast

function toast(msg, kind = '') {
  const t = h('div', { class: `toast ${kind}` }, msg);
  Object.assign(t.style, {
    position: 'fixed', right: '20px', bottom: '20px', maxWidth: '460px', zIndex: 50,
    background: 'var(--text)', color: 'var(--bg)', padding: '10px 14px', borderRadius: '10px', boxShadow: 'var(--shadow)', fontSize: '13px',
  });
  document.body.append(t);
  setTimeout(() => t.remove(), kind === 'bad' ? 9000 : 5000);
}

// ------------------------------------------------------------------ actions

async function refresh(force = false) {
  const r = await send({ type: 'sync', force });
  if (r && !r.ok && r.error) toast(r.error.message, 'bad');
}

async function onDownload(a, btn) {
  btn.disabled = true;
  btn.classList.add('spin');
  const r = await send({ type: 'download', assignment: a });
  btn.disabled = false;
  btn.classList.remove('spin');
  if (r.ok) toast(`Saved: ${r.value}`);
  else toast(r.error.message, 'bad');
}

async function onToggle(a) {
  state.marks = await toggleMark(a.id);
  render();
}

// ------------------------------------------------------------------ chrome

function renderNav() {
  const nav = $('nav');
  nav.replaceChildren();
  const pending = pendingAssignments(state.data, state.marks).filter((a) => a.days <= 3).length;
  const lowAtt = attendanceRows(state.data).filter((r) => r.danger).length;
  nav.append(
    h('div', { class: 'brand' }, h('img', { src: '../icons/icon-96.png', alt: '' }), h('div', {}, h('b', {}, 'VTOP'), h('span', {}, state.data.regNo || 'VIT student portal'))),
  );
  for (const [key, label, ic] of VIEWS) {
    const count = key === 'assignments' ? pending : key === 'attendance' ? lowAtt : 0;
    nav.append(
      h('a', { href: `#${key}`, 'aria-current': currentView() === key ? 'page' : false }, icon(ic), label, count ? h('span', { class: 'count' }, count) : null),
    );
  }
  nav.append(
    h('div', { class: 'spacer' }),
    h(
      'div',
      { class: 'foot' },
      h('div', {}, state.data.semester?.name || 'Semester not loaded'),
      h('button', { class: 'btn sm', onclick: () => send({ type: 'openApp', app: 'exams' }) }, icon('external'), 'Exam Schedule app'),
    ),
  );
}

function renderTopbar() {
  const view = currentView();
  const title = EXAM_APP ? 'Exam Schedule' : (VIEWS.find(([k]) => k === view) || [])[1] || HIDDEN_VIEWS[view];
  const s = state.sync;
  const right = h('div', { class: 'right' });
  if (state.data.semester && view !== 'settings' && view !== 'setup') {
    const sem = view === 'exams' && state.data.exams?.examSemester ? state.data.exams.examSemester.name : state.data.semester.name;
    right.append(h('span', { class: 'pill accent' }, sem));
  }
  right.append(
    s.running
      ? h('span', { class: 'row small muted' }, icon('refresh', 'spinning'), s.progress || 'Syncing…')
      : h('span', { class: 'small muted', title: state.data.updatedAt ? new Date(state.data.updatedAt).toLocaleString() : '' }, state.data.updatedAt ? `Updated ${timeAgo(state.data.updatedAt)}` : 'Not synced yet'),
    h('button', { class: 'btn', disabled: s.running, onclick: () => refresh(false), title: 'Refresh from VTOP' }, icon('refresh'), 'Refresh'),
  );
  if (EXAM_APP) right.append(h('button', { class: 'btn ghost', onclick: () => send({ type: 'openApp', app: 'dashboard' }) }, icon('external'), 'Dashboard'));
  $('topbar').replaceChildren(h('h1', {}, title), right);
  document.title = `${title} · VTOP`;
}

function renderBanner() {
  const box = $('banner');
  box.replaceChildren();
  const err = state.sync.lastError;
  const view = currentView();
  if (err && !state.sync.running) {
    const e = explainError(err);
    const hasData = Boolean(state.data.updatedAt);
    box.append(
      h(
        'div',
        { class: `banner ${hasData ? '' : 'bad'}` },
        icon('alert'),
        h('div', { class: 'grow' }, h('b', {}, e.title), h('div', { class: 'small' }, e.message), hasData ? h('div', { class: 'small muted' }, `Showing data from ${timeAgo(state.data.updatedAt)}.`) : null),
        e.setup && view !== 'setup' ? h('a', { class: 'btn sm', href: '#setup' }, 'Open setup') : h('button', { class: 'btn sm', onclick: () => refresh(false) }, 'Retry'),
      ),
    );
  }
  const sectionFor = { assignments: 'assignments', attendance: 'attendance', exams: 'exams', timetable: 'timetable', calendar: 'calendar' }[view];
  const secErr = sectionFor && state.data[sectionFor]?.error;
  if (secErr && !state.sync.running) {
    box.append(
      h('div', { class: 'banner' }, icon('alert'), h('div', { class: 'grow' }, h('b', {}, 'This page could not be refreshed'), h('div', { class: 'small' }, secErr.message, state.data[sectionFor]?.updatedAt ? ` — showing the copy from ${timeAgo(state.data[sectionFor].updatedAt)}.` : ''))),
    );
  }
}

// ------------------------------------------------------------------ views

function card(title, iconName, body, action) {
  return h('div', { class: 'card' }, h('header', {}, icon(iconName), h('h3', { class: 'grow' }, title), action || null), body);
}

function emptyState(text, withSetup = false) {
  return h('div', { class: 'empty' }, text, withSetup && !state.data.updatedAt ? h('div', { style: { marginTop: '8px' } }, h('a', { class: 'btn sm', href: '#setup' }, 'Set up')) : null);
}

function viewOverview() {
  const d = state.data;
  const all = allAssignments(d, state.marks);
  const pending = all.filter((a) => a.state === 'pending');
  const due3 = pending.filter((a) => a.days <= 3);
  const att = attendanceRows(d);
  const low = att.filter((r) => r.danger);
  const lowest = att.slice().sort((a, b) => a.ratio - b.ratio)[0];
  const exams = upcomingExams(d);
  const today = daySchedule(d);

  const stats = h(
    'div',
    { class: 'grid3' },
    h('a', { class: `card stat ${due3.length ? 'bad' : pending.length ? 'warn' : 'ok'}`, href: '#assignments', style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { class: 'k' }, 'Assignments pending'), h('div', { class: 'v' }, pending.length),
      h('div', { class: 's' }, due3.length ? `${due3.length} due in the next 3 days` : pending.length ? `next ${relativeDays(pending[0].days)}` : 'Nothing pending 🎉')),
    h('a', { class: `card stat ${low.length ? 'bad' : 'ok'}`, href: '#attendance', style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { class: 'k' }, 'Attendance'), h('div', { class: 'v' }, lowest ? `${lowest.percent}%` : '—'),
      h('div', { class: 's' }, !att.length ? 'No data yet' : low.length ? `${low.length} course${low.length > 1 ? 's' : ''} below 75%` : `Lowest: ${lowest.code}`)),
    h('a', { class: `card stat ${exams[0] && daysUntil(exams[0].date) <= 3 ? 'warn' : ''}`, href: '#exams', style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { class: 'k' }, 'Next exam'), h('div', { class: 'v' }, exams[0] ? relativeDays(daysUntil(exams[0].date)) : '—'),
      h('div', { class: 's' }, exams[0] ? `${exams[0].category} · ${exams[0].code} · ${formatDate(exams[0].date)}` : 'No upcoming exams scheduled')),
    h('a', { class: 'card stat', href: '#timetable', style: { textDecoration: 'none', color: 'inherit' } },
      h('div', { class: 'k' }, 'Today'), h('div', { class: 'v' }, today.off ? 'Off' : today.classes.length),
      h('div', { class: 's' }, today.off ? today.note : `${today.classes.length === 1 ? 'class' : 'classes'}${today.note ? ` · ${today.note}` : ''}`)),
  );

  const soon = all.filter((a) => (a.state === 'pending' && a.days <= 14) || (a.state === 'missed' && a.days >= -3)).slice(0, 8);
  const dueCard = card('Due soon', 'clipboard', soon.length ? h('div', { class: 'list' }, soon.map((a) => assignmentItem(a, { compact: true }))) : emptyState(d.assignments ? 'No assignments due in the next two weeks.' : 'Assignments not loaded yet.', true), h('a', { href: '#assignments', class: 'small' }, 'All assignments'));

  const idx = currentClassIndex(today.classes);
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const todayBody = today.off
    ? emptyState(`No classes today — ${today.note}.`)
    : today.classes.length
      ? h('div', { class: 'list' }, today.classes.map((c, i) => classItem(c, i === idx.now ? 'now' : i === idx.next ? 'next' : minutesOf(c.end) <= nowMin ? 'past' : '')))
      : emptyState(d.timetable ? 'No classes today.' : 'Timetable not loaded yet.');
  const todayCard = card(`Today · ${formatDate(isoDate(), { weekday: 'long', day: 'numeric', month: 'short' })}`, 'clock', [today.note && !today.off ? h('div', { class: 'pill info', style: { marginBottom: '8px' } }, today.note) : null, todayBody], h('a', { href: '#timetable', class: 'small' }, 'Week'));

  const alerts = attendanceAlerts(d).slice(0, 5);
  const attCard = card('Attendance watch', 'pie', alerts.length
    ? h('div', { class: 'list' }, alerts.map((r) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', { class: 'row' }, h('span', { class: 'code' }, r.code), h('span', { class: 'title ellipsis' }, r.title)), h('div', { class: 'sub' }, `${r.attended}/${r.total} · ${r.advice.text}`)),
      h('span', { class: `att-pct ${r.danger ? 'bad' : 'warn'}` }, `${r.percent}%`))))
    : emptyState(att.length ? 'Every course is safely above 75%.' : 'Attendance not loaded yet.'), h('a', { href: '#attendance', class: 'small' }, 'Details'));

  const exCard = card('Upcoming exams', 'award', exams.length
    ? h('div', { class: 'list' }, exams.slice(0, 4).map((e) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', { class: 'row' }, h('span', { class: 'pill accent' }, e.category), h('span', { class: 'code' }, e.code), h('span', { class: 'title ellipsis' }, e.title)), h('div', { class: 'sub' }, [e.examTime, e.venue && `Venue ${e.venue}`, e.seatNo && `Seat ${e.seatNo}`].filter(Boolean).join(' · ') || 'Time/venue not published yet')),
      h('div', { class: 'when' }, h('b', {}, formatDate(e.date, { day: 'numeric', month: 'short' })), h('span', { class: 'small muted' }, relativeDays(daysUntil(e.date)))))))
    : emptyState(d.exams ? 'No upcoming exams published.' : 'Exam schedule not loaded yet.'), h('a', { href: '#exams', class: 'small' }, 'Schedule'));

  return h('div', { class: 'stack' }, stats, h('div', { class: 'grid2' }, h('div', { class: 'stack' }, dueCard, attCard), h('div', { class: 'stack' }, todayCard, exCard)));
}

function viewAssignments() {
  const all = allAssignments(state.data, state.marks);
  const counts = { pending: 0, missed: 0, done: 0, all: all.length };
  for (const a of all) {
    if (a.state === 'pending' || a.state === 'nodate') counts.pending++;
    else counts[a.state]++;
  }
  const f = state.ui.daFilter;
  const chip = (key, label) => h('button', { class: 'chip', 'aria-pressed': String(f === key), onclick: () => { state.ui.daFilter = key; render(); } }, label, h('span', { class: 'count' }, counts[key]));
  const g = state.ui.daGroup;
  const gchip = (key, label) => h('button', { class: 'chip', 'aria-pressed': String(g === key), onclick: () => { state.ui.daGroup = key; render(); } }, label);

  const shown = all.filter((a) => (f === 'all' ? true : f === 'pending' ? a.state === 'pending' || a.state === 'nodate' : a.state === f));
  const groups = new Map();
  if (g === 'course') {
    for (const c of state.data.assignments?.courses || []) groups.set(`${c.code} · ${c.title}`, []);
    for (const a of shown) groups.get(`${a.courseCode} · ${a.courseTitle}`)?.push(a);
  } else {
    const order = ['Overdue', 'Due today', 'Due tomorrow', 'This week', 'Next week', 'Later', 'No due date'];
    for (const o of order) groups.set(o, []);
    for (const a of shown) groups.get(f === 'done' ? 'Later' : assignmentBucket(a))?.push(a);
    if (f === 'done') {
      groups.clear();
      groups.set('Uploaded / done', shown.slice().reverse());
    }
  }
  const body = [];
  for (const [name, items] of groups) {
    if (!items.length) continue;
    body.push(h('div', { class: 'group-title' }, `${name} (${items.length})`), h('div', { class: 'list' }, items.map((a) => assignmentItem(a, { onDownload, onToggle }))));
  }
  const toolbar = h('div', { class: 'row wrap', style: { marginBottom: '14px', gap: '14px' } },
    h('div', { class: 'chips' }, chip('pending', 'Pending'), chip('missed', 'Overdue'), chip('done', 'Uploaded'), chip('all', 'All')),
    h('div', { class: 'chips', style: { marginLeft: 'auto' } }, gchip('date', 'By due date'), gchip('course', 'By course')));
  const courses = state.data.assignments?.courses || [];
  return h('div', { class: 'stack' },
    h('div', { class: 'card' }, toolbar, body.length ? body : emptyState(!state.data.assignments ? 'Assignments have not been loaded yet.' : f === 'pending' ? 'Nothing pending. Nice.' : 'Nothing here.', true)),
    h('p', { class: 'small muted' }, `${courses.length} course${courses.length === 1 ? '' : 's'} with digital assignments. "Uploaded" comes from VTOP's Last Updated column. "Done" marks you add are stored only in this browser. VTOP gives a due date, not a time — upload before the portal closes on that day.`));
}

function viewAttendance() {
  const rows = attendanceRows(state.data).sort((a, b) => a.ratio - b.ratio);
  if (!rows.length) return h('div', { class: 'card' }, emptyState(state.data.attendance ? 'VTOP has no attendance for this semester yet.' : 'Attendance has not been loaded yet.', true));
  const table = h('table', { class: 't' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Course'), h('th', {}, 'Slot'), h('th', {}, 'Attended'), h('th', { style: { width: '22%' } }, 'Percentage'), h('th', {}, 'What you can do'))),
    h('tbody', {}, rows.map((r) => {
      const cls = r.danger ? 'bad' : r.advice.canMiss === 0 ? 'warn' : 'ok';
      return h('tr', { class: 'att-row' },
        h('td', {}, h('div', { class: 'row' }, h('span', { class: 'code' }, r.code), h('b', { class: 'ellipsis' }, r.title)), h('div', { class: 'small muted' }, [r.type, r.faculty].filter(Boolean).join(' · '))),
        h('td', { class: 'small' }, r.slot || '—'),
        h('td', { class: 'mono' }, `${r.attended} / ${r.total}`),
        h('td', {}, h('div', { class: 'row' }, h('span', { class: `att-pct ${cls}` }, `${r.percent}%`), h('div', { class: `bar grow ${cls === 'ok' ? '' : cls}` }, h('i', { style: { width: `${Math.min(100, r.ratio * 100)}%` } })))),
        h('td', {}, h('span', { class: `pill ${cls}` }, r.advice.text)));
    })));
  return h('div', { class: 'stack' }, h('div', { class: 'card', style: { padding: '6px 8px' } }, table),
    h('p', { class: 'small muted' }, 'VIT needs 75% per course, and VTOP rounds up, so 74.01% counts. Labs are counted in 2-hour sessions. "Can skip" assumes no more classes are added before you skip; the safe number drops if you miss classes in a row early on.'));
}

function examCard(e) {
  const d = fromIso(e.date);
  const days = daysUntil(e.date);
  const start = examDateTime(e);
  let count = relativeDays(days);
  if (days === 0 && start) {
    const mins = Math.round((start - new Date()) / 60000);
    count = mins > 0 ? `in ${Math.floor(mins / 60)}h ${mins % 60}m` : 'today';
  }
  return h('div', { class: `exam-card ${days !== null && days <= 2 && days >= 0 ? 'soon' : ''}` },
    h('div', { class: 'datebox' }, h('div', { class: 'm' }, d ? d.toLocaleDateString('en-IN', { month: 'short' }) : '—'), h('div', { class: 'd' }, d ? d.getDate() : '?'), h('div', { class: 'w' }, d ? DAY_SHORT[d.getDay()] : '')),
    h('div', {},
      h('div', { class: 'row wrap' }, h('span', { class: 'code' }, e.code), h('b', {}, e.title)),
      h('div', { class: 'exam-meta' },
        e.examTime ? h('span', {}, icon('clock'), e.examTime) : h('span', {}, icon('clock'), 'Time not published'),
        e.reportingTime ? h('span', {}, `Report by ${e.reportingTime}`) : null,
        e.session ? h('span', {}, `Session ${e.session}`) : null,
        h('span', {}, icon('map'), e.venue ? `${e.venue}${e.seatLocation ? ` · ${e.seatLocation}` : ''}` : 'Venue not allotted yet'),
        e.seatNo ? h('span', {}, `Seat ${e.seatNo}`) : null,
        e.slot ? h('span', {}, `Slot ${e.slot}`) : null)),
    h('div', { class: 'countdown' }, h('b', {}, count), h('span', { class: 'small muted' }, e.category)));
}

function icsFor(exams) {
  const pad = (n) => String(n).padStart(2, '0');
  const stampOf = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  const esc = (s) => String(s || '').replace(/[\\,;]/g, (c) => `\\${c}`);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//VTOP Widget//Exams//EN', 'CALSCALE:GREGORIAN'];
  for (const e of exams) {
    const start = examDateTime(e);
    if (!start) continue;
    const m = /-\s*(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(e.examTime || '');
    let end = null;
    if (m) {
      let hh = Number(m[1]) % 12;
      if (m[3] && m[3].toUpperCase() === 'PM') hh += 12;
      end = new Date(start);
      end.setHours(hh, Number(m[2]));
    }
    const hasTime = /\d/.test(e.examTime || '');
    lines.push('BEGIN:VEVENT', `UID:${e.code}-${e.date}-${e.category}@vtop-widget`, `DTSTAMP:${stampOf(new Date())}`);
    if (hasTime) lines.push(`DTSTART:${stampOf(start)}`, `DTEND:${stampOf(end && end > start ? end : new Date(start.getTime() + 3 * 3600_000))}`);
    else lines.push(`DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`);
    lines.push(`SUMMARY:${esc(`${e.category}: ${e.code} ${e.title}`)}`, `LOCATION:${esc([e.venue, e.seatLocation, e.seatNo && `Seat ${e.seatNo}`].filter(Boolean).join(', '))}`, `DESCRIPTION:${esc(e.reportingTime ? `Report by ${e.reportingTime}` : '')}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function viewExams() {
  const up = upcomingExams(state.data);
  const past = pastExams(state.data);
  const groups = new Map();
  for (const e of up) {
    if (!groups.has(e.category)) groups.set(e.category, []);
    groups.get(e.category).push(e);
  }
  const body = [];
  for (const [cat, items] of groups) {
    const first = items[0];
    body.push(h('div', { class: 'card' }, h('header', {}, icon('award'), h('h3', { class: 'grow' }, cat === 'FAT' ? 'FAT — Final Assessment Test' : cat), h('span', { class: 'small muted' }, `${items.length} exam${items.length > 1 ? 's' : ''} · from ${formatDate(first.date)}`)), items.map(examCard)));
  }
  if (!body.length) body.push(h('div', { class: 'card' }, emptyState(state.data.exams ? 'No upcoming exams are published on VTOP yet.' : 'The exam schedule has not been loaded yet.', true)));
  const actions = h('div', { class: 'row wrap' },
    up.length ? h('button', { class: 'btn', onclick: () => {
      const blob = new Blob([icsFor(up)], { type: 'text/calendar' });
      const a = h('a', { href: URL.createObjectURL(blob), download: 'VTOP-exams.ics' });
      document.body.append(a);
      a.click();
      a.remove();
    } }, icon('calendar'), 'Add to calendar (.ics)') : null,
    past.length ? h('button', { class: 'btn ghost', onclick: () => { state.ui.showPast = !state.ui.showPast; render(); } }, state.ui.showPast ? 'Hide past exams' : `Show past exams (${past.length})`) : null);
  if (state.ui.showPast && past.length) {
    body.push(h('div', { class: 'card' }, h('header', {}, icon('check'), h('h3', {}, 'Already written')), past.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(examCard)));
  }
  return h('div', { class: 'stack' }, actions, ...body, h('p', { class: 'small muted' }, 'Venues and seat numbers usually appear on VTOP a day or two before each exam; the widget picks them up on the next refresh.'));
}

function viewTimetable() {
  const tt = state.data.timetable;
  if (!tt?.classes?.length) return h('div', { class: 'card' }, emptyState(tt ? 'VTOP returned no timetable for this semester.' : 'The timetable has not been loaded yet.', true));
  const today = daySchedule(state.data);
  const idx = currentClassIndex(today.classes);
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const todayCard = card(`Today · ${DAY_NAMES[new Date().getDay()]}${today.note ? ` · ${today.note}` : ''}`, 'clock',
    today.off ? emptyState(`No classes — ${today.note}`) : today.classes.length ? h('div', { class: 'list' }, today.classes.map((c, i) => classItem(c, i === idx.now ? 'now' : i === idx.next ? 'next' : minutesOf(c.end) <= nowMin ? 'past' : ''))) : emptyState('No classes today.'));

  const days = [1, 2, 3, 4, 5];
  if (tt.classes.some((c) => c.day === 6)) days.push(6);
  if (tt.classes.some((c) => c.day === 0)) days.push(0);
  const startMin = Math.min(8 * 60, ...tt.classes.map((c) => minutesOf(c.start)));
  const endMin = Math.max(18 * 60, ...tt.classes.map((c) => minutesOf(c.end)));
  const PX = 1.05;
  const height = Math.ceil((endMin - startMin) * PX);
  const week = h('div', { class: 'week', style: { '--days': days.length, '--h': `${height}px` } });
  week.style.setProperty('--days', days.length);
  week.style.setProperty('--h', `${height}px`);
  const todayDow = today.weekday;
  week.append(h('div', {}), ...days.map((d) => h('div', { class: `dayhead ${d === todayDow ? 'today' : ''}` }, DAY_SHORT[d])));
  const hours = h('div', { class: 'hours' });
  for (let m = Math.ceil(startMin / 60) * 60; m <= endMin; m += 60) hours.append(h('span', { style: { top: `${(m - startMin) * PX}px` } }, to12h(`${Math.floor(m / 60)}:00`).replace(':00', '')));
  week.append(hours);
  for (const d of days) {
    const col = h('div', { class: `col ${d === todayDow ? 'today' : ''}` });
    for (let m = Math.ceil(startMin / 60) * 60; m <= endMin; m += 60) col.append(h('div', { class: 'line', style: { top: `${(m - startMin) * PX}px` } }));
    for (const c of tt.classes.filter((x) => x.day === d)) {
      const top = (minutesOf(c.start) - startMin) * PX;
      const hgt = (minutesOf(c.end) - minutesOf(c.start)) * PX - 2;
      col.append(h('div', { class: `slotblock ${c.isLab ? 'lab' : ''}`, style: { top: `${top}px`, height: `${hgt}px` }, title: `${c.code} ${c.title}\n${to12h(c.start)}–${to12h(c.end)} · ${c.slot} · ${c.venue}` }, h('b', {}, c.code), `${c.venue} · ${c.slot}`));
    }
    if (d === todayDow && nowMin >= startMin && nowMin <= endMin) col.append(h('div', { class: 'nowline', style: { top: `${(nowMin - startMin) * PX}px` } }));
    week.append(col);
  }
  const courses = h('table', { class: 't' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Course'), h('th', {}, 'Type'), h('th', {}, 'Slot'), h('th', {}, 'Venue'), h('th', {}, 'Faculty'))),
    h('tbody', {}, tt.courses.map((c) => h('tr', {}, h('td', {}, h('div', { class: 'row' }, h('span', { class: 'code' }, c.code), h('span', {}, c.title))), h('td', { class: 'small' }, c.type || (c.isLab ? 'Lab' : 'Theory')), h('td', { class: 'small mono' }, c.slot), h('td', {}, c.venue), h('td', { class: 'small' }, c.faculty || '—')))));
  return h('div', { class: 'stack' }, todayCard, card('Week', 'grid', week), card('Registered courses', 'clipboard', courses),
    h('p', { class: 'small muted' }, 'Class times come from VIT\'s FFCS slot timings. Working Saturdays and holidays from the academic calendar are applied to "Today".'));
}

function viewCalendar() {
  const cal = state.data.calendar;
  if (!cal?.days || !Object.keys(cal.days).length) return h('div', { class: 'card' }, emptyState(cal ? 'VTOP has not published the academic calendar for this semester yet.' : 'The academic calendar has not been loaded yet.', true));
  const monthKeys = [...new Set(Object.keys(cal.days).map((k) => k.slice(0, 7)))].sort();
  const thisMonth = isoDate().slice(0, 7);
  let cur = state.ui.calMonth && monthKeys.includes(state.ui.calMonth) ? state.ui.calMonth : monthKeys.includes(thisMonth) ? thisMonth : monthKeys[monthKeys.length - 1];
  const i = monthKeys.indexOf(cur);
  const [y, m] = cur.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysIn = new Date(y, m, 0).getDate();
  const todayIso = isoDate();
  const grid = h('div', { class: 'cal' }, DAY_SHORT.map((d) => h('div', { class: 'wd' }, d)));
  for (let k = 0; k < first.getDay(); k++) grid.append(h('div', { class: 'day blank' }));
  for (let day = 1; day <= daysIn; day++) {
    const iso = `${cur}-${String(day).padStart(2, '0')}`;
    const e = cal.days[iso] || {};
    const cls = { 'Instructional Day': 'inst', Holiday: 'hol', 'No Instructional Day': 'noinst', Exam: 'exam' }[e.status] || '';
    grid.append(h('div', { class: `day ${cls} ${iso === todayIso ? 'today' : ''}` },
      h('div', { class: 'n' }, day),
      e.status ? h('div', { class: 'lbl' }, e.status) : null,
      e.dayOrder && fromIso(iso).getDay() !== DAY_NAMES.indexOf(e.dayOrder) ? h('div', { class: 'note' }, `${e.dayOrder} timetable`) : null,
      (e.notes || []).map((n) => h('div', { class: 'note' }, n))));
  }
  const head = h('div', { class: 'cal-head' },
    h('button', { class: 'btn icon', disabled: i <= 0, onclick: () => { state.ui.calMonth = monthKeys[i - 1]; render(); }, title: 'Previous month' }, icon('chevronL')),
    h('h3', {}, first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })),
    h('button', { class: 'btn icon', disabled: i >= monthKeys.length - 1, onclick: () => { state.ui.calMonth = monthKeys[i + 1]; render(); }, title: 'Next month' }, icon('chevronR')),
    monthKeys.includes(thisMonth) && cur !== thisMonth ? h('button', { class: 'btn sm ghost', onclick: () => { state.ui.calMonth = thisMonth; render(); } }, 'Today') : null,
    h('span', { class: 'grow' }),
    cal.groups?.length > 1
      ? h('select', { style: { width: 'auto' }, onchange: async (ev) => { await saveSettings({ classGroupId: ev.target.value }); toast('Class group saved — refreshing the calendar…'); refresh(true); } },
        cal.groups.map((g) => h('option', { value: g.id, selected: g.id === cal.classGroupId }, g.name)))
      : h('span', { class: 'small muted' }, cal.classGroupName || ''));
  const legend = h('div', { class: 'legend' },
    h('span', {}, h('i', { style: { background: 'var(--ok-soft)' } }), 'Instructional day'),
    h('span', {}, h('i', { style: { background: 'var(--bad-soft)' } }), 'Holiday'),
    h('span', {}, h('i', { style: { background: 'var(--surface-3)' } }), 'No instructional day'),
    h('span', {}, h('i', { style: { background: 'var(--warn-soft)' } }), 'Exams'));
  const upcoming = Object.entries(cal.days)
    .filter(([iso, e]) => iso >= todayIso && daysUntil(iso) <= 75 && ((e.status === 'Holiday') || (e.status === 'No Instructional Day' && ![0, 6].includes(fromIso(iso).getDay())) || (e.dayOrder && fromIso(iso).getDay() === 6) || e.status === 'Exam'))
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(0, 12);
  const list = upcoming.length
    ? h('div', { class: 'list' }, upcoming.map(([iso, e]) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', { class: 'title' }, e.notes?.length ? e.notes.join(', ') : e.status), h('div', { class: 'sub' }, e.dayOrder ? `Working day — follows ${e.dayOrder}'s timetable` : e.status)),
      h('div', { class: 'when' }, h('b', {}, formatDate(iso)), h('span', { class: 'small muted' }, relativeDays(daysUntil(iso)))))))
    : emptyState('Nothing special in the next few weeks.');
  return h('div', { class: 'grid2', style: { gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)' } },
    h('div', { class: 'card' }, head, grid, legend),
    card('Coming up', 'info', list));
}

// ------------------------------------------------------------------ settings & setup

async function ping(live) {
  state.ui.pinging = true;
  render();
  const r = await send({ type: 'ping', live });
  state.ui.pinging = false;
  state.ui.ping = r;
  render();
}

function connectionCard() {
  const p = state.ui.ping;
  let body;
  if (state.ui.pinging) body = h('div', { class: 'row muted' }, icon('refresh', 'spinning'), 'Checking (this can take up to a minute if cli-top has to log in)…');
  else if (!p) body = h('p', { class: 'muted small' }, 'Press "Test connection" to check the bridge, cli-top and your VTOP session.');
  else if (!p.ok) {
    const e = explainError(p.error);
    body = h('div', { class: 'banner bad' }, icon('alert'), h('div', {}, h('b', {}, e.title), h('div', { class: 'small' }, p.error.message)));
  } else {
    const v = p.value;
    body = h('div', {},
      h('div', { class: `banner ${v.live === false ? 'bad' : 'info'}` }, icon(v.live === false ? 'alert' : 'check'), h('div', {}, h('b', {}, v.live === false ? 'Bridge works, but VTOP could not be read' : v.live ? 'Everything works' : 'Bridge is installed'), v.liveError ? h('div', { class: 'small' }, v.liveError) : null)),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Bridge version'), h('dd', {}, v.version || '?'),
        h('dt', {}, 'cli-top'), h('dd', {}, v.cliTopPath || 'not found'),
        h('dt', {}, 'cli-top login file'), h('dd', {}, v.configPath || 'not found'),
        h('dt', {}, 'Registration no.'), h('dd', {}, v.regNo || '—')));
  }
  return card('Connection', 'plug', body, h('div', { class: 'row' },
    h('button', { class: 'btn', disabled: state.ui.pinging, onclick: () => ping(true) }, 'Test connection')));
}

function viewSettings() {
  const s = state.settings;
  const set = (key, parse = (v) => v) => async (ev) => {
    const el = ev.target;
    const value = el.type === 'checkbox' ? el.checked : parse(el.value);
    state.settings = await saveSettings({ [key]: value });
    if (key === 'theme') applyTheme(value);
    toast('Saved');
  };
  const sems = state.data.semesterList?.items || [];
  const groups = state.data.calendar?.groups || [];
  const general = card('Preferences', 'settings', h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'Refresh from VTOP every'),
      h('select', { onchange: set('refreshHours', Number) }, [1, 2, 3, 6, 12, 24].map((n) => h('option', { value: n, selected: Number(s.refreshHours) === n }, `${n} hour${n > 1 ? 's' : ''}`))),
      h('span', { class: 'hint' }, 'Runs in the background while the browser is open, plus once when it starts.')),
    h('div', { class: 'field' }, h('label', {}, 'Semester'),
      h('select', { onchange: async (ev) => { state.settings = await saveSettings({ semesterId: ev.target.value }); toast('Saved — refreshing…'); refresh(true); } },
        h('option', { value: '', selected: !s.semesterId }, `Automatic${state.data.semester?.auto ? ` (${state.data.semester.name})` : ''}`),
        sems.map((x) => h('option', { value: x.id, selected: s.semesterId === x.id }, x.name)))),
    groups.length ? h('div', { class: 'field' }, h('label', {}, 'Academic calendar class group'),
      h('select', { onchange: async (ev) => { state.settings = await saveSettings({ classGroupId: ev.target.value }); refresh(true); } },
        h('option', { value: '', selected: !s.classGroupId }, 'Automatic (Combined)'), groups.map((g) => h('option', { value: g.id, selected: s.classGroupId === g.id }, g.name)))) : null,
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: s.notifications, onchange: set('notifications') }), 'Desktop notifications for deadlines, exams and low attendance'),
    h('div', { class: 'field' }, h('label', {}, 'Remind me about an assignment'),
      h('select', { onchange: set('remindDays', Number) }, [[0, 'on the due date'], [1, '1 day before'], [2, '2 days before'], [3, '3 days before'], [5, '5 days before']].map(([v, l]) => h('option', { value: v, selected: Number(s.remindDays) === v }, l)))),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: s.showBadge, onchange: set('showBadge') }), 'Show the number of assignments due in 3 days on the toolbar icon'),
    h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: s.openDownloads, onchange: set('openDownloads') }), 'Open question papers after downloading'),
    h('div', { class: 'field' }, h('label', {}, 'Theme'),
      h('select', { onchange: set('theme') }, [['auto', 'Follow system'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('option', { value: v, selected: s.theme === v }, l))))));

  const paths = card('cli-top location (optional)', 'folder', h('div', {},
    h('p', { class: 'small muted', style: { marginTop: 0 } }, 'Leave empty to detect automatically. Fill in only if Test connection says cli-top or its login file was not found.'),
    h('div', { class: 'field' }, h('label', {}, 'Path to cli-top'), h('input', { type: 'text', value: s.cliTopPath, placeholder: 'e.g. C:\\Users\\you\\Downloads\\cli-top.exe', onchange: set('cliTopPath', (v) => v.trim().replace(/^"|"$/g, '')) })),
    h('div', { class: 'field' }, h('label', {}, 'Path to cli-top-config.env'), h('input', { type: 'text', value: s.configPath, placeholder: 'e.g. C:\\Users\\you\\AppData\\Roaming\\cli-top\\cli-top-config.env', onchange: set('configPath', (v) => v.trim().replace(/^"|"$/g, '')) }))));

  const tools = card('Tools', 'info', h('div', { class: 'row wrap' },
    h('button', { class: 'btn', onclick: () => refresh(true) }, icon('refresh'), 'Full refresh now'),
    h('button', { class: 'btn', onclick: async () => { const r = await send({ type: 'openFolder' }); if (!r.ok) toast(r.error.message, 'bad'); } }, icon('folder'), 'Open downloads folder'),
    h('button', { class: 'btn', onclick: exportDiagnostics }, icon('file'), 'Export diagnostics'),
    h('a', { class: 'btn ghost', href: '#setup' }, 'Setup guide'),
    h('button', { class: 'btn ghost', onclick: async () => { if (confirm('Forget all cached VTOP data? Your settings are kept.')) { await browser.storage.local.remove(['data', 'sync', 'debug', 'notified']); toast('Cache cleared'); refresh(true); } } }, 'Clear cached data')),
  );
  return h('div', { class: 'grid2' }, h('div', { class: 'stack' }, connectionCard(), paths, tools), general);
}

async function exportDiagnostics() {
  const { debug = {}, data = {}, sync = {}, settings = {} } = await browser.storage.local.get(['debug', 'data', 'sync', 'settings']);
  const report = {
    note: 'Contains your VTOP pages (marks of personal data). Share only with someone helping you fix the widget.',
    extensionVersion: browser.runtime.getManifest().version,
    at: new Date().toISOString(),
    settings: { ...settings },
    sync,
    summary: {
      semester: data.semester,
      assignments: (data.assignments?.courses || []).map((c) => ({ code: c.code, items: c.items?.length })),
      attendance: data.attendance?.items?.length,
      exams: data.exams?.items?.length,
      timetableCourses: data.timetable?.courses?.length,
      calendarDays: Object.keys(data.calendar?.days || {}).length,
      errors: Object.fromEntries(['assignments', 'attendance', 'exams', 'timetable', 'calendar'].map((k) => [k, data[k]?.error || null])),
    },
    pages: debug.pages || {},
  };
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `vtop-widget-diagnostics-${isoDate()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
}

function viewSetup() {
  const p = state.ui.ping;
  const v = p?.ok ? p.value : null;
  const bridgeOk = Boolean(p?.ok);
  const cliOk = Boolean(v?.cliTopPath) || (p && !p.ok && !['no_bridge', 'no_clitop', 'bridge_crashed'].includes(p.error.kind));
  const loginOk = Boolean(v?.live);
  const dataOk = Boolean(state.data.updatedAt);
  const step = (ok, bad, title, ...body) => h('div', { class: `step ${ok ? 'ok' : bad ? 'bad' : ''}` }, h('div', {}, h('h4', {}, title), ...body), h('div'));
  if (!p && !state.ui.pinging) setTimeout(() => ping(true), 0);
  return h('div', { class: 'stack', style: { maxWidth: '860px' } },
    h('div', { class: 'card' }, h('div', { class: 'steps' },
      step(cliOk, false, 'Install cli-top and log in once',
        h('p', {}, 'The widget uses ACM-VIT\'s cli-top to log in to VTOP, so you never type the captcha. If you already use cli-top, skip this.'),
        h('pre', { class: 'cmd' }, 'cli-top login\ncli-top profile'),
        h('p', {}, 'Download cli-top from ', h('a', { href: 'https://cli-top.acmvit.in', target: '_blank', rel: 'noreferrer' }, 'cli-top.acmvit.in'), '. "cli-top profile" should print your profile; that confirms the login works.')),
      step(bridgeOk, p && !p.ok && p.error.kind === 'no_bridge', 'Install the bridge (one time)',
        h('p', {}, 'Run the bridge file for your system once, from the "Step 2 - Bridge" folder (Windows: double-click ', h('code', { class: 'cmd' }, 'vtop-bridge-windows-x64.exe'), '). It registers itself with Firefox, Chrome and Edge and finds cli-top. Restart the browser afterwards.'),
        p && !p.ok && p.error.kind === 'no_bridge' ? h('p', {}, h('b', {}, 'Not detected yet.')) : null),
      step(loginOk, v && v.live === false, 'Check the connection',
        h('p', {}, loginOk ? `Connected as ${v.regNo}.` : v?.liveError || (p && !p.ok ? p.error.message : 'Checking…')),
        h('button', { class: 'btn sm', disabled: state.ui.pinging, onclick: () => ping(true) }, state.ui.pinging ? 'Checking…' : 'Check again')),
      step(dataOk, false, 'Load your data',
        h('p', {}, dataOk ? `Last loaded ${timeAgo(state.data.updatedAt)}. You're done — use the toolbar button, the sidebar (Alt+Shift+V) or this dashboard.` : 'The first load reads all your pages from VTOP and takes about 20–60 seconds.'),
        h('button', { class: 'btn sm primary', disabled: state.sync.running || !loginOk, onclick: () => refresh(true) }, state.sync.running ? state.sync.progress || 'Loading…' : 'Load now')))),
    h('p', { class: 'small muted' }, 'Your VTOP password is never stored by this extension. cli-top keeps it (encrypted) on your computer; the bridge only reuses cli-top\'s VTOP session and asks cli-top to log in again when VTOP expires it.'));
}

// ------------------------------------------------------------------ render loop

function render() {
  applyTheme(state.settings.theme);
  document.body.classList.toggle('app-exams', EXAM_APP);
  const view = currentView();
  const focused = document.activeElement;
  if (view === 'settings' && focused && focused.tagName === 'INPUT' && $('view').contains(focused)) return; // don't clobber typing
  if (!EXAM_APP) renderNav();
  renderTopbar();
  renderBanner();
  const fn = { overview: viewOverview, assignments: viewAssignments, attendance: viewAttendance, exams: viewExams, timetable: viewTimetable, calendar: viewCalendar, settings: viewSettings, setup: viewSetup }[view];
  const scroll = window.scrollY;
  $('view').replaceChildren(fn());
  window.scrollTo(0, scroll);
}

async function load() {
  Object.assign(state, await getAll());
  render();
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.data || changes.sync || changes.marks || changes.settings) load();
});
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  render();
});
setInterval(() => {
  const v = currentView();
  if (v === 'overview' || v === 'timetable' || v === 'exams') render(); // keep "now" and countdowns fresh
}, 60_000);
load();
