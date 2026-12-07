// Renders every screen with data produced by integration.test.js, using a
// stub of the WebExtension `browser` API, and fails on any page error.
// Usage: node ui-screens.mjs [outDir]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] || path.join(ROOT, 'tests', 'screens');
fs.mkdirSync(OUT, { recursive: true });
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', '.sample-data.json'), 'utf8'));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, 'extension', decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(path.join(ROOT, 'extension')) || !fs.existsSync(p)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

function shim(store) {
  const listeners = [];
  window.browser = {
    storage: {
      local: {
        async get(keys) {
          const ks = keys == null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(ks.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
        },
        async set(obj) {
          Object.assign(store, structuredClone(obj));
          listeners.forEach((f) => f(Object.fromEntries(Object.keys(obj).map((k) => [k, { newValue: obj[k] }])), 'local'));
        },
        async remove() {},
      },
      onChanged: { addListener: (f) => listeners.push(f) },
    },
    runtime: {
      async sendMessage(msg) {
        if (msg.type === 'ping') return { ok: true, value: { version: '1.0.0', live: true, regNo: '23BME0001', cliTopPath: 'C:\\Users\\student\\AppData\\Roaming\\npm\\node_modules\\cli-top\\npm\\bin\\native\\cli-top.exe', configPath: 'C:\\Users\\student\\AppData\\Roaming\\cli-top\\cli-top-config.env' } };
        return { ok: true, value: null };
      },
      getManifest: () => ({ version: '1.0.0' }),
      getURL: (p) => `/${p}`,
    },
    sidebarAction: { open() {} },
  };
}

const store = { data, sync: { lastSuccess: data.updatedAt }, settings: {}, marks: {} };
const browser = await chromium.launch();
const errors = [];
const shots = [
  ['overview', '/pages/app.html#overview', 1280, 900],
  ['assignments', '/pages/app.html#assignments', 1280, 900],
  ['attendance', '/pages/app.html#attendance', 1280, 700],
  ['exams', '/pages/app.html#exams', 1280, 900],
  ['timetable', '/pages/app.html#timetable', 1280, 1500],
  ['calendar', '/pages/app.html#calendar', 1280, 900],
  ['settings', '/pages/app.html#settings', 1280, 1000],
  ['setup', '/pages/app.html#setup', 1280, 900],
  ['exam-app', '/pages/app.html?app=exams', 900, 800],
  ['widget', '/pages/widget.html', 400, 600],
  ['sidebar', '/pages/widget.html?mode=sidebar', 340, 900],
];
for (const scheme of ['light', 'dark']) {
  for (const [name, url, w, hgt] of shots) {
    if (scheme === 'dark' && !['overview', 'widget', 'exams'].includes(name)) continue;
    const page = await browser.newPage({ viewport: { width: w, height: hgt }, colorScheme: scheme });
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && errors.push(`${name}: ${m.text()}`));
    await page.addInitScript(shim, store);
    await page.goto(base + url);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, `${name}${scheme === 'dark' ? '-dark' : ''}.png`), fullPage: name !== 'widget' });
    await page.close();
  }
}
// Error state with no data
{
  const page = await browser.newPage({ viewport: { width: 400, height: 500 } });
  page.on('pageerror', (e) => errors.push(`error-state: ${e.message}`));
  await page.addInitScript(shim, { sync: { lastError: { kind: 'no_bridge', message: 'The VTOP bridge helper is not installed. Run vtop-bridge once (see Settings → Setup).' } } });
  await page.goto(`${base}/pages/widget.html`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'widget-error.png') });
}
await browser.close();
server.close();
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`ok — screenshots in ${OUT}`);
