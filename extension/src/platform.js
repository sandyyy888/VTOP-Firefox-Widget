// Browser-specific parts, Firefox version. build-chrome.sh swaps this file for
// chrome/src/platform.js in the Chrome/Edge build.
import { Syncer, syncAll } from './sync.js';

/** Reads everything from VTOP. Firefox's background page can parse HTML itself. */
export async function collect(bridge, prev, settings, force, onProgress) {
  const syncer = new Syncer(bridge, { onProgress });
  try {
    return { data: await syncAll(syncer, prev, settings, { force }), debug: syncer.debug };
  } catch (e) {
    e.debug = syncer.debug;
    throw e;
  }
}

/** Extra background messages (none in Firefox). */
export function handlePlatformMessage() {
  return undefined;
}

/** Returns a function that opens the sidebar; call it directly inside a click. */
export function sidebarOpener() {
  return () => browser.sidebarAction.open();
}

/** Keyboard shortcut: Firefox opens the sidebar itself via _execute_sidebar_action. */
export function openSidebarFromCommand() {}
