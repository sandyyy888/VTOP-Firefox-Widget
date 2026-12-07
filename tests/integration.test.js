// End-to-end data pipeline test without Firefox:
//   extension sync code (Node + jsdom)  ->  real vtop-bridge binary over the
//   native-messaging protocol  ->  fake VTOP server, with a fake cli-top that
//   "logs in" by writing a fresh session into cli-top-config.env.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { startMockVtop } from './mockvtop.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vtopw-'));
const home = path.join(tmp, 'home');
const bridgeBin = path.join(tmp, 'vtop-bridge');
const fakeCli = path.join(tmp, 'bin', 'cli-top');
const configDir = path.join(home, '.config', 'cli-top');
const configFile = path.join(configDir, 'cli-top-config.env');
let server;
let session = 'good';
const log = [];
const cliRuns = () => (fs.existsSync(path.join(tmp, 'cli-runs')) ? fs.readFileSync(path.join(tmp, 'cli-runs'), 'utf8').trim().split('\n').length : 0);

// Minimal browser.runtime.connectNative backed by a child process.
function installBrowserShim(env) {
  globalThis.browser = {
    runtime: {
      connectNative(name) {
        const listeners = { msg: [], disc: [] };
        const port = {
          error: null,
          onMessage: { addListener: (f) => listeners.msg.push(f) },
          onDisconnect: { addListener: (f) => listeners.disc.push(f) },
          postMessage: (m) => {
            const data = Buffer.from(JSON.stringify(m));
            const len = Buffer.alloc(4);
            len.writeUInt32LE(data.length);
            child.stdin.write(Buffer.concat([len, data]));
          },
          disconnect: () => child.kill(),
        };
        if (name !== 'vtop_bridge') {
          setTimeout(() => listeners.disc.forEach((f) => f({ error: { message: 'No such native application ' + name } })), 5);
          return { ...port, postMessage() {} };
        }
        const child = spawn(bridgeBin, ['/fake/manifest.json', 'vtop-widget@sandyyy888'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
        let buf = Buffer.alloc(0);
        child.stdout.on('data', (chunk) => {
          buf = Buffer.concat([buf, chunk]);
          while (buf.length >= 4) {
            const n = buf.readUInt32LE(0);
            if (buf.length < 4 + n) break;
            const msg = JSON.parse(buf.subarray(4, 4 + n).toString());
            buf = buf.subarray(4 + n);
            listeners.msg.forEach((f) => f(msg));
          }
        });
        child.on('exit', () => listeners.disc.forEach((f) => f({ error: null })));
        return port;
      },
    },
  };
  const { window } = new JSDOM('');
  globalThis.DOMParser = window.DOMParser;
}

before(async () => {
  fs.mkdirSync(path.dirname(fakeCli), { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  execFileSync('go', ['build', '-o', bridgeBin, '.'], { cwd: path.join(ROOT, 'bridge'), stdio: 'inherit' });
  // Fake cli-top: like the real one, `cli-top profile` logs in when needed and
  // saves the session (values double-quoted the way cli-top's viper writes them).
  fs.writeFileSync(fakeCli, `#!/bin/sh
echo run >> "${tmp}/cli-runs"
mkdir -p "${configDir}"
cat > "${configFile}" <<'X'
CSRF="\\"csrf-good\\""
JSESSIONID="\\"good\\""
SERVERID="\\"srv1\\""
REGNO="\\"23BME0001\\""
VTOP_USERNAME="\\"23BME0001\\""
PASSWORD="\\"encrypted\\""
X
echo "Name: Test Student"
`, { mode: 0o755 });
  // Start with an expired session on disk, as after a night with Firefox closed.
  fs.writeFileSync(configFile, 'CSRF="old"\nJSESSIONID="expired"\nREGNO="23BME0001"\n');
  server = await startMockVtop({ validSession: () => session, log });
  const { port } = server.address();
  installBrowserShim({
    PATH: `${path.dirname(fakeCli)}:/usr/bin:/bin`,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    VTOP_BRIDGE_TEST_BASE_URL: `http://127.0.0.1:${port}`,
    VTOP_BRIDGE_TEST_COOLDOWN_MS: '0',
  });
});

after(() => {
  server?.close();
});

test('full sync through the real bridge, with automatic re-login via cli-top', async (t) => {
  const { Bridge } = await import('../extension/src/bridge.js');
  const { Syncer, syncAll } = await import('../extension/src/sync.js');
  const { DEFAULT_SETTINGS } = await import('../extension/src/store.js');
  const bridge = new Bridge(async () => ({ cliTopPath: '', configPath: '' }));
  t.after(() => bridge.close());
  const progress = [];
  const syncer = new Syncer(bridge, { onProgress: (p) => progress.push(p) });
  const data = await syncAll(syncer, {}, DEFAULT_SETTINGS, { force: true });

  assert.equal(cliRuns(), 1, 'cli-top should be asked to log in exactly once');
  assert.equal(data.regNo, '23BME0001');
  assert.equal(data.semester.id, 'VL20262701');
  assert.equal(data.semester.auto, true);
  assert.equal(data.attendance.items.length, 3);
  assert.deepEqual(data.assignments.courses.map((c) => [c.code, c.items.length]), [['BMEE301L', 3], ['BMEE402L', 2]]);
  assert.ok(data.assignments.courses[0].items.every((a) => a.id && a.dueDate));
  assert.equal(data.exams.items.length, 3);
  assert.equal(data.timetable.courses.length, 3);
  assert.ok(Object.keys(data.calendar.days).length >= 150, 'six months of calendar days');
  assert.equal(data.calendar.classGroupId, 'COMB');
  for (const k of ['assignments', 'attendance', 'exams', 'timetable', 'calendar']) assert.equal(data[k].error, null, k);
  assert.ok(progress.includes('Reading assignments…'));
  // every POST carried the session's CSRF token and registration number
  assert.equal(log.filter((l) => l.accepted).length, 17);
  assert.equal(log.filter((l) => !l.accepted).length, 1, 'only the first request hits the expired session');
  assert.ok(log.filter((l) => l.accepted).every((l) => l.form._csrf === 'csrf-good' && l.form.authorizedID === '23BME0001'));
  fs.writeFileSync(path.join(ROOT, 'tests', '.sample-data.json'), JSON.stringify(data));

  // Second sync: session still valid, so no new login; cached sections not refetched.
  const before = log.length;
  const again = await syncAll(new Syncer(bridge), data, DEFAULT_SETTINGS, {});
  assert.equal(cliRuns(), 1);
  assert.ok(!log.slice(before).some((l) => l.path === '/vtop/processViewCalendar'), 'calendar is cached for a day');
  assert.equal(again.assignments.courses.length, 2);

  // VTOP expires the session mid-day: the bridge re-logs in transparently.
  session = 'good2';
  fs.writeFileSync(fakeCli, fs.readFileSync(fakeCli, 'utf8').replace(/(JSESSIONID=.*)good/, '$1good2'));
  const third = await syncAll(new Syncer(bridge), again, DEFAULT_SETTINGS, {});
  assert.equal(cliRuns(), 2);
  assert.equal(third.attendance.items.length, 3);

  // Question paper download lands in ~/Downloads/VTOP Widget/DA/<course>/
  const r = await bridge.call('download', {
    path: '/vtop/examinations/doDownloadQuestion/', form: { code: 'DA01QP', classIdNumber: 'VL2026270100512' },
    folder: 'DA/BMEE301L Design of Machine Elements', fileName: 'Digital Assignment - I - QP', open: false,
  });
  assert.equal(r.file, path.join(home, 'Downloads', 'VTOP Widget', 'DA', 'BMEE301L Design of Machine Elements', 'Digital Assignment - I - QP.pdf'));
  assert.ok(fs.readFileSync(r.file, 'utf8').startsWith('%PDF'));
  bridge.close();
});

test('clear errors when things are missing', async (t) => {
  const { Bridge, BridgeError } = await import('../extension/src/bridge.js');
  // bridge not installed
  const real = browser.runtime.connectNative;
  browser.runtime.connectNative = () => real('vtop_bridge_missing');
  await assert.rejects(new Bridge(async () => ({})).call('ping'), (e) => e instanceof BridgeError && e.kind === 'no_bridge');
  browser.runtime.connectNative = real;
  // cli-top path wrong and session expired
  session = 'other';
  const b = new Bridge(async () => ({ cliTopPath: '/nope/cli-top', configPath: configFile }));
  t.after(() => b.close());
  await assert.rejects(b.page('/vtop/processViewStudentAttendance', {}), (e) => e.kind === 'no_clitop');
  b.close();
  session = 'good2';
});
