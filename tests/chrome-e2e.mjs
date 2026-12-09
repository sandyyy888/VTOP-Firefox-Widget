// End-to-end test in a real Chromium browser:
//   the Chrome build of the extension (service worker + offscreen parser)
//   -> vtop-bridge, installed and registered by its own installer
//   -> fake VTOP, with a fake cli-top that logs in when the session has expired.
// Nothing is stubbed inside the browser. Usage: node chrome-e2e.mjs [screenshotDir]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { startMockVtop } from './mockvtop.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.argv[2] || path.join(ROOT, 'tests', 'screens', 'chrome');
const CHROME_ID = 'pflhhfiljmdbghchfaafmnedmjbmfpdl';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vtopw-chrome-'));
const home = path.join(tmp, 'home');
const cfgHome = path.join(home, '.config');
const profile = path.join(cfgHome, 'chromium'); // Chromium's default profile folder on Linux
const cliDir = path.join(home, '.config', 'cli-top');
const cliConfig = path.join(cliDir, 'cli-top-config.env');
const fakeCli = path.join(tmp, 'bin', 'cli-top');
const ext = path.join(tmp, 'extension');
fs.mkdirSync(profile, { recursive: true });
fs.mkdirSync(cliDir, { recursive: true });
fs.mkdirSync(path.dirname(fakeCli), { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

// Fake cli-top: `cli-top profile` "logs in" by saving a fresh session, quoted like viper writes it.
fs.writeFileSync(fakeCli, `#!/bin/sh
echo run >> "${tmp}/cli-runs"
cat > "${cliConfig}" <<'X'
CSRF="\\"csrf-good\\""
JSESSIONID="\\"good\\""
SERVERID="\\"srv1\\""
REGNO="\\"23BME0001\\""
VTOP_USERNAME="\\"23BME0001\\""
PASSWORD="\\"encrypted\\""
X
echo "Name: Test Student"
`, { mode: 0o755 });
// An expired session on disk, like the morning after.
fs.writeFileSync(cliConfig, 'CSRF="old"\nJSESSIONID="expired"\nREGNO="23BME0001"\n');
const cliRuns = () => (fs.existsSync(path.join(tmp, 'cli-runs')) ? fs.readFileSync(path.join(tmp, 'cli-runs'), 'utf8').trim().split('\n').length : 0);

const log = [];
let session = 'good';
const server = await startMockVtop({ log, validSession: () => session });
const env = {
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: cfgHome,
  XDG_DATA_HOME: path.join(home, '.local', 'share'),
  PATH: `${path.dirname(fakeCli)}:${process.env.PATH}`,
  VTOP_BRIDGE_TEST_BASE_URL: `http://127.0.0.1:${server.address().port}`,
  VTOP_BRIDGE_TEST_COOLDOWN_MS: '0',
};

// 1. Build the bridge and run its real installer.
const bridgeBin = path.join(tmp, 'vtop-bridge');
execFileSync('go', ['build', '-o', bridgeBin, '.'], { cwd: path.join(ROOT, 'bridge'), stdio: 'inherit' });
const installOut = execFileSync(bridgeBin, ['install'], { env, input: '' }).toString();
assert.match(installOut, /registered with: .*Chromium/, installOut);
const hostManifest = JSON.parse(fs.readFileSync(path.join(profile, 'NativeMessagingHosts', 'vtop_bridge.json'), 'utf8'));
assert.deepEqual(hostManifest.allowed_origins, [`chrome-extension://${CHROME_ID}/`]);

// 2. Build the Chrome version and start Chromium with it.
execFileSync(path.join(ROOT, 'build-chrome.sh'), [ext]);
const errors = [];
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: true,
  env,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  assert.equal(id, CHROME_ID, 'the manifest key must give the fixed extension id');

  // 3. On first start the extension syncs by itself; wait for it.
  const store = (keys) => worker.evaluate((k) => chrome.storage.local.get(k), keys);
  const t0 = Date.now();
  let st;
  for (;;) {
    st = await store(['data', 'sync']);
    if (st.sync && !st.sync.running && (st.sync.lastSuccess || st.sync.lastError)) break;
    if (Date.now() - t0 > 120_000) throw new Error(`sync did not finish: ${JSON.stringify(st.sync)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.equal(st.sync.lastError, null, JSON.stringify(st.sync.lastError));
  const data = st.data;
  assert.equal(cliRuns(), 1, 'cli-top logged in exactly once');
  assert.equal(data.regNo, '23BME0001');
  assert.deepEqual(data.assignments.courses.map((c) => [c.code, c.items.length]), [['BMEE301L', 3], ['BMEE402L', 2]]);
  assert.equal(data.attendance.items.length, 3);
  assert.equal(data.exams.items.length, 3);
  assert.equal(data.timetable.courses.length, 3);
  assert.ok(Object.keys(data.calendar.days).length >= 150);
  for (const k of ['assignments', 'attendance', 'exams', 'timetable', 'calendar']) assert.equal(data[k].error, null, k);
  console.log(`✓ first sync in ${((Date.now() - t0) / 1000).toFixed(1)} s, through the offscreen parser`);

  // 4. Toolbar badge: DAs due within 3 days.
  const badge = await worker.evaluate(() => chrome.action.getBadgeText({}));
  assert.ok(Number(badge) >= 1, `badge "${badge}"`);

  // 5. Pages, each in a real extension tab; message round-trips from a page.
  const open = async (p, w = 1280, h = 900) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: w, height: h });
    page.on('pageerror', (e) => errors.push(`${p}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${p}: ${m.text()}`));
    await page.goto(`chrome-extension://${id}/${p}`);
    await page.waitForTimeout(700);
    return page;
  };
  const setup = await open('pages/app.html#setup');
  const ping = await setup.evaluate(() => chrome.runtime.sendMessage({ type: 'ping', live: true }));
  assert.equal(ping.ok, true, JSON.stringify(ping));
  assert.equal(ping.value.regNo, '23BME0001');
  assert.equal(ping.value.live, true);
  console.log('✓ setup page reaches the bridge and VTOP');

  // VTOP expires the session; a manual refresh logs in again through cli-top.
  session = 'good2';
  fs.writeFileSync(fakeCli, fs.readFileSync(fakeCli, 'utf8').replace(/(JSESSIONID=.*)good/, '$1good2'));
  const refresh = await setup.evaluate(() => chrome.runtime.sendMessage({ type: 'sync', force: true }));
  assert.equal(refresh.ok, true, JSON.stringify(refresh));
  assert.equal(cliRuns(), 2);
  console.log('✓ expired session renewed through cli-top during a refresh');

  // Question paper download through the background.
  await worker.evaluate(() => chrome.storage.local.get('settings').then(({ settings = {} }) => chrome.storage.local.set({ settings: { ...settings, openDownloads: false } })));
  const withQp = data.assignments.courses.flatMap((c) => c.items.map((a) => ({ ...a, courseCode: c.code, courseTitle: c.title }))).find((a) => a.qp);
  const dl = await setup.evaluate((a) => chrome.runtime.sendMessage({ type: 'download', assignment: a }), withQp);
  assert.equal(dl.ok, true, JSON.stringify(dl));
  assert.ok(dl.value.startsWith(path.join(home, 'Downloads', 'VTOP Widget', 'DA')), dl.value);
  assert.ok(fs.readFileSync(dl.value, 'utf8').startsWith('%PDF'));
  console.log('✓ question paper saved to', path.relative(home, dl.value));
  await setup.screenshot({ path: path.join(SHOTS, 'setup.png') });

  for (const view of ['overview', 'assignments', 'attendance', 'exams', 'timetable', 'calendar', 'settings']) {
    const page = await open(`pages/app.html#${view}`);
    const text = await page.locator('main, body').first().innerText();
    assert.ok(!/Not loaded yet|couldn.t read/i.test(text), `${view} shows no data`);
    await page.screenshot({ path: path.join(SHOTS, `${view}.png`), fullPage: true });
    await page.close();
  }
  const exams = await open('pages/app.html?app=exams', 900, 800);
  await exams.screenshot({ path: path.join(SHOTS, 'exam-app.png') });
  const widget = await open('pages/widget.html', 400, 600);
  assert.match(await widget.innerText('body'), /Assignment 1 - Conduction/);
  await widget.screenshot({ path: path.join(SHOTS, 'popup.png') });
  const side = await open('pages/sidebar.html', 360, 900);
  await side.screenshot({ path: path.join(SHOTS, 'side-panel.png'), fullPage: true });
  console.log('✓ dashboard, exam app, popup and side panel render with live data');
  assert.deepEqual(errors, [], errors.join('\n'));
  console.log(`ok — Chromium end-to-end passed; screenshots in ${SHOTS}`);
} finally {
  await context.close();
  server.close();
}
