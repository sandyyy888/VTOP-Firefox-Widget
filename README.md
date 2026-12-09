# VTOP Widget for Firefox, Chrome and Edge

A browser extension for VIT's VTOP (Firefox, Chrome, Edge, Brave). It shows your **digital assignments (DA)**, **attendance**, **exam schedule**, **timetable** and **academic calendar**, and you never type the VTOP captcha. You log in once through ACM-VIT's [cli-top](https://cli-top.acmvit.in), and after that the extension reuses cli-top's session. When VTOP expires that session, the extension asks cli-top to log in again in the background.

What you get:

| Where | What |
|---|---|
| **Dashboard window** (Alt+Shift+D) | Overview, Assignments, Attendance, Exam Schedule, Timetable, Academic Calendar, Settings |
| **Exam Schedule app** (Alt+Shift+E) | A separate window with only the exam schedule, plus `.ics` export to Google Calendar or Outlook |
| **Sidebar widget** (Alt+Shift+V) | Due assignments, today's classes, attendance watch and next exams, docked beside any page |
| **Toolbar popup** | The same widget from the toolbar button. The badge shows how many DAs are due within 3 days |
| **Notifications** | DA reminders (configurable, 2 days before by default), exams today and tomorrow, attendance below 75% |

### What it cannot do

- **It is not an OS desktop widget.** A browser extension cannot put a widget on the Windows or macOS desktop. You get the "app" windows above and the sidebar (side panel in Chrome/Edge). All of them need the browser to be running.
- **It does not refresh while the browser is closed.** It syncs when the browser starts and then every 3 hours (you can change this in Settings).
- **"Uploaded" is only as good as VTOP.** It comes from VTOP's *Last Updated* column. The "Done" marks you add yourself are stored only in this browser profile.
- **VTOP gives a due date, not a time.** Upload before the portal closes on that day.

## How it works

```
Browser extension ──native messaging──▶ vtop-bridge (small helper program)
                                             │ reads cli-top's saved session (cli-top-config.env)
                                             │ calls VTOP with it
                                             └─ session expired? runs `cli-top profile`,
                                                which logs in again, then retries
```

- Your VTOP password is **never** stored or seen by the extension or the bridge. cli-top keeps it (encrypted) on your computer, as it already does.
- The bridge only talks to `https://vtop.vit.ac.in`. It refuses any other path or host.
- Question papers download to `Downloads/VTOP Widget/DA/<course>/`.

## Setup (once)

**Easiest:** download [`release/VTOP-Widget-1.0.0.zip`](release/VTOP-Widget-1.0.0.zip), unzip it and follow `START-HERE.txt`. It contains the bridge for every system, the Chrome/Edge extension folder (load it with *Load unpacked*, no signing), and the Firefox extension with one-click signing scripts (`sign-extension-windows.bat` / `sign-extension-mac-linux.sh`) that sign it with your AMO keys and open it in Firefox. Rebuild the zip with `./package.sh`. The steps below are the same thing in detail.

### 1. cli-top: install it and log in once

Install cli-top by following https://cli-top.acmvit.in, then in a terminal:

```bash
cli-top login
```

```bash
cli-top profile
```

If `profile` prints your details, the login works. This is the only time you solve a captcha.

### 2. Bridge: run it once

Pick the file for your computer from [`dist/`](dist):

| System | File |
|---|---|
| Windows (most laptops) | `vtop-bridge-windows-x64.exe` |
| Windows on ARM (Snapdragon) | `vtop-bridge-windows-arm64.exe` |
| Mac with Apple Silicon (M1–M4) | `vtop-bridge-macos-arm64` |
| Intel Mac | `vtop-bridge-macos-x64` |
| Linux | `vtop-bridge-linux-x64` |

- **Windows:** double-click it. SmartScreen may warn because the file isn't code-signed; choose *More info → Run anyway*. The bridge then:
  - copies itself to `%LOCALAPPDATA%\VTOP-Widget`;
  - registers with Firefox, Chrome, Edge, Brave and Chromium;
  - finds cli-top and its login.

  Press Enter to close the window.
- **macOS / Linux:** run it from a terminal:

  ```bash
  chmod +x vtop-bridge-macos-arm64 && xattr -d com.apple.quarantine vtop-bridge-macos-arm64 2>/dev/null; ./vtop-bridge-macos-arm64
  ```

  On Linux, skip the `xattr` part. If Firefox is the Flatpak or Snap version, native messaging may be blocked by the sandbox; use the `.deb`, `.rpm` or tarball Firefox instead.

If it says cli-top was not found, paste the path it asks for, or set it later in the extension's **Settings → cli-top location**.

### 3. Extension: install it

**Chrome, Edge or Brave: no signing needed.** Build the Chrome version with `./build-chrome.sh` (or use the folder from the release zip), move the folder somewhere permanent, open `chrome://extensions` (`edge://extensions`), turn on *Developer mode*, click *Load unpacked* and choose the folder. It stays installed across restarts. Chrome/Edge **116 or newer** is required.

**Firefox.** Release Firefox only installs **signed** extensions, even for personal use. Signing is *not* publishing: an "unlisted" signature means Mozilla checks the file and gives it back to you, and it never appears on the store. Two options:

**A. Sign it for yourself (recommended; it stays installed and gets no warnings)**

1. Create a free account on https://addons.mozilla.org and get API keys under *Developer Hub → Manage API Keys*.
2. Run:
   ```bash
   cd tests && npm install
   ```
   ```bash
   npx web-ext sign --source-dir ../extension --channel=unlisted --api-key=YOUR_JWT_ISSUER --api-secret=YOUR_JWT_SECRET
   ```
   "Unlisted" means it is signed but not published; nobody else sees it.
3. Drag the `.xpi` from `tests/web-ext-artifacts/` onto Firefox and click *Add*.

**B. Quick test without signing:** in Firefox go to `about:debugging` → *This Firefox* → *Load Temporary Add-on* and pick `extension/manifest.json`. It is removed when Firefox restarts. (Firefox Developer Edition or Nightly with `xpinstall.signatures.required = false` in `about:config` can keep an unsigned copy installed.)

Firefox **142 or newer** is required.

### 4. Done

After install, the extension opens a Setup page that checks all three steps live. Press **Load now**.

## Daily use

- Toolbar button: quick look. **Alt+Shift+V**: sidebar. **Alt+Shift+D**: dashboard. **Alt+Shift+E**: exam app.
- Click **Refresh** anywhere to sync now.
- To change shortcuts, go to `about:addons` → gear icon → *Manage Extension Shortcuts*.
- **Semester** is picked automatically: the latest semester that has DA courses. You can override it in Settings. If the old semester still has upcoming exams (e.g. FAT after the new semester's list appears), those exams are kept.

## Troubleshooting

| You see | Do this |
|---|---|
| "The bridge helper is not installed" | Run the `dist/` file again, then restart the browser. |
| "cli-top was not found" | Settings → *cli-top location* → paste the full path. On Windows with npm, it is usually `%APPDATA%\npm\node_modules\cli-top\npm\bin\native\cli-top.exe`. |
| "cli-top could not log in" | Your VTOP password changed, or cli-top needs an update. Run `cli-top login` in a terminal again. |
| A section says it couldn't read VTOP's page | VTOP changed its HTML. Settings → **Export diagnostics** saves the raw pages so the parser can be fixed. |
| Anything else | Run the bridge with `doctor` (for example `vtop-bridge-windows-x64.exe doctor`). It shows where cli-top and its login were found and makes a live VTOP request. |

To uninstall the bridge, run the same file with `uninstall`.

## Development

```
bridge/      Go native-messaging host (standard library only)
extension/   the extension, Firefox manifest (MV3, no build step, no dependencies)
  src/platform.js  Firefox-specific parts
chrome/      Chrome/Edge manifest + platform.js/offscreen page (build-chrome.sh merges them)
  src/       parsers.js (VTOP HTML → data), sync.js, model.js, background.js
  pages/     app.html (dashboard + exam app), widget.html (popup + sidebar)
tests/       parser tests, end-to-end test, fake VTOP server, screenshot script
dist/        prebuilt bridge binaries (rebuild with ./build.sh)
```

```bash
cd bridge && go test ./...
```

```bash
cd tests && npm install && node --test
```

`node --test` runs the parser tests and an end-to-end test. The end-to-end test goes from the extension's sync code through the **real bridge binary** to a fake VTOP. It also runs a fake cli-top that logs in again when the session expires partway through.

```bash
cd tests && node ui-screens.mjs
```

This renders every screen with Playwright into `tests/screens/`.

```bash
cd tests && node chrome-e2e.mjs
```

This one runs the Chrome build in real Chromium against the fake VTOP (needs Playwright's Chromium).

### Known gaps

- The parsers were written against cli-top's VTOP parsers and the page structures they use. They were tested against fixtures, **not yet against your live VTOP account**. If a section shows a parse error on first use, export diagnostics and fix `extension/src/parsers.js`. Each section fails on its own, so one broken page doesn't blank the others.
- The Chrome build is tested end to end inside real Chromium (`node tests/chrome-e2e.mjs`). That test covers the real bridge installer, native messaging, the offscreen parser, automatic sync, session renewal, QP download and every page. The side panel's open button and the Alt+Shift+V shortcut can't be driven headless and are untested.
- The Firefox build shares all of that code except `src/platform.js`. It was tested with a Firefox API shim, not inside a real Firefox profile. Load it once with `about:debugging` before signing.
