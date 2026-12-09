// Firefox exposes the WebExtension API as `browser`; Chrome and Edge only as
// `chrome` (with the same promise-based methods in Manifest V3).
if (typeof globalThis.browser === 'undefined' && typeof globalThis.chrome !== 'undefined') {
  globalThis.browser = globalThis.chrome;
}
