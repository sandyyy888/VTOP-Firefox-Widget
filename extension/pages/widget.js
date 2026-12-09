import '../src/compat.js';
import { getAll, send } from '../src/store.js';
import { h, icon, applyTheme, assignmentItem, classItem, explainError } from '../src/ui.js';
import { allAssignments, attendanceAlerts, upcomingExams, daySchedule, currentClassIndex } from '../src/model.js';
import { sidebarOpener } from '../src/platform.js';
import { formatDate, relativeDays, daysUntil, timeAgo, minutesOf } from '../src/util.js';

const SIDEBAR = new URLSearchParams(location.search).get('mode') === 'sidebar' || document.documentElement.dataset.mode === 'sidebar';
const openPanel = sidebarOpener();

function openSidebar() {
  const opened = openPanel();
  Promise.resolve(opened).catch(() => {}).finally(() => window.close());
}
document.body.classList.toggle('sidebar', SIDEBAR);
const $ = (id) => document.getElementById(id);
let state = { data: {}, sync: {}, marks: {}, settings: {} };

const open = (app, view) => {
  send({ type: 'openApp', app, view });
  if (!SIDEBAR) window.close();
};

function section(title, ic, link, ...body) {
  return h('div', { class: 'w-sec' }, h('h4', {}, icon(ic), title, link ? h('a', { onclick: () => open('dashboard', link) }, 'All') : null), ...body);
}

function render() {
  applyTheme(state.settings.theme);
  const { data, sync } = state;
  $('head').replaceChildren(
    h('img', { src: '../icons/icon-96.png', alt: '' }),
    h('div', { class: 't' }, h('b', {}, data.regNo ? `VTOP · ${data.regNo}` : 'VTOP'),
      sync.running ? h('span', { class: 'row' }, icon('refresh', 'spinning'), sync.progress || 'Syncing…') : h('span', {}, data.updatedAt ? `Updated ${timeAgo(data.updatedAt)}` : 'Not synced yet')),
    h('button', { class: 'btn sm', disabled: sync.running, title: 'Refresh from VTOP', onclick: () => send({ type: 'sync' }) }, icon('refresh')),
  );

  const body = [];
  if (sync.lastError && !sync.running) {
    const e = explainError(sync.lastError);
    body.push(h('div', { class: `banner ${data.updatedAt ? '' : 'bad'}`, style: { margin: 0 } }, icon('alert'),
      h('div', { class: 'grow small' }, h('b', {}, e.title), h('div', {}, e.message)),
      e.setup ? h('button', { class: 'btn sm', onclick: () => open('dashboard', 'setup') }, 'Setup') : null));
  }

  const all = allAssignments(data, state.marks);
  const due = all.filter((a) => (a.state === 'pending' && a.days <= 10) || (a.state === 'missed' && a.days >= -2)).slice(0, SIDEBAR ? 10 : 5);
  const more = all.filter((a) => a.state === 'pending').length - due.filter((a) => a.state === 'pending').length;
  body.push(section('Assignments due', 'clipboard', 'assignments',
    due.length ? h('div', { class: 'list' }, due.map((a) => assignmentItem(a, { compact: true }))) : h('div', { class: 'empty' }, data.assignments ? 'Nothing due in the next 10 days.' : 'Not loaded yet.'),
    more > 0 ? h('div', { class: 'small muted' }, `+${more} more pending later`) : null));

  const today = daySchedule(data);
  const idx = currentClassIndex(today.classes);
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const upcomingClasses = today.classes.map((c, i) => [c, i]).filter(([c, i]) => SIDEBAR || i === idx.now || minutesOf(c.end) > nowMin);
  body.push(section(`Today${today.note ? ` · ${today.note}` : ''}`, 'clock', 'timetable',
    today.off ? h('div', { class: 'empty' }, `No classes — ${today.note}`)
      : upcomingClasses.length ? h('div', { class: 'list' }, upcomingClasses.map(([c, i]) => classItem(c, i === idx.now ? 'now' : i === idx.next ? 'next' : minutesOf(c.end) <= nowMin ? 'past' : '')))
        : h('div', { class: 'empty' }, data.timetable ? (today.classes.length ? 'Done for today.' : 'No classes today.') : 'Not loaded yet.')));

  const alerts = attendanceAlerts(data).slice(0, 4);
  if (alerts.length) {
    body.push(section('Attendance watch', 'pie', 'attendance', h('div', { class: 'list' }, alerts.map((r) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', { class: 'row' }, h('span', { class: 'code' }, r.code), h('span', { class: 'title ellipsis' }, r.title)), h('div', { class: 'sub' }, r.advice.text)),
      h('span', { class: `att-pct ${r.danger ? 'bad' : 'warn'}` }, `${r.percent}%`))))));
  }

  const exams = upcomingExams(data).slice(0, SIDEBAR ? 6 : 3);
  body.push(section('Next exams', 'award', null,
    exams.length ? h('div', { class: 'list' }, exams.map((e) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('div', { class: 'row' }, h('span', { class: 'code' }, e.code), h('span', { class: 'title ellipsis' }, e.title)), h('div', { class: 'sub' }, [e.category, e.examTime, e.venue].filter(Boolean).join(' · '))),
      h('div', { class: 'when' }, h('b', {}, formatDate(e.date, { day: 'numeric', month: 'short' })), h('span', { class: 'small muted' }, relativeDays(daysUntil(e.date)))))))
      : h('div', { class: 'empty' }, data.exams ? 'No upcoming exams published.' : 'Not loaded yet.')));

  $('body').replaceChildren(...body);
  $('foot').replaceChildren(
    h('button', { class: 'btn', onclick: () => open('dashboard') }, icon('home'), 'Dashboard'),
    h('button', { class: 'btn', onclick: () => open('exams') }, icon('award'), 'Exams'),
    SIDEBAR ? h('button', { class: 'btn', onclick: () => open('dashboard', 'calendar') }, icon('calendar'), 'Calendar')
      : h('button', { class: 'btn', title: 'Open as a sidebar (Alt+Shift+V)', onclick: openSidebar }, icon('sidebar'), 'Sidebar'),
  );
}

async function load() {
  state = await getAll();
  render();
}
browser.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && (c.data || c.sync || c.marks || c.settings)) load();
});
setInterval(render, 60_000);
load();
