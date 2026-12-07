// Storage layout (browser.storage.local):
//   settings  – user preferences
//   data      – everything read from VTOP (per-section, each with updatedAt/error)
//   sync      – state of the last/ongoing sync
//   marks     – assignments the user ticked off by hand  { [id]: true }
//   notified  – notification de-duplication keys { [key]: timestamp }
//   debug     – last raw HTML per page, only for "Export diagnostics"

export const DEFAULT_SETTINGS = {
  cliTopPath: '',
  configPath: '',
  refreshHours: 3,
  notifications: true,
  remindDays: 2,
  semesterId: '', // '' = automatic (latest semester with registered courses)
  classGroupId: '', // '' = automatic (COMB if present)
  showBadge: true,
  openDownloads: true,
  theme: 'auto',
};

export async function getSettings() {
  const { settings } = await browser.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  await browser.storage.local.set({ settings: next });
  return next;
}

export async function getAll() {
  const r = await browser.storage.local.get(['settings', 'data', 'sync', 'marks']);
  return {
    settings: { ...DEFAULT_SETTINGS, ...(r.settings || {}) },
    data: r.data || {},
    sync: r.sync || {},
    marks: r.marks || {},
  };
}

export async function toggleMark(id) {
  const { marks = {} } = await browser.storage.local.get('marks');
  if (marks[id]) delete marks[id];
  else marks[id] = Date.now();
  await browser.storage.local.set({ marks });
  return marks;
}

export function send(msg) {
  return browser.runtime.sendMessage(msg);
}
