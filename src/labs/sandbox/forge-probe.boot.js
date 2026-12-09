// @ts-check
// The self-test's forge probe (scripts/lab-security.sh, `make lab-security`): a sandbox document whose script, instead
// of running labs, tries to reach the app from inside the frame. It is built into `forgeProbeSrcdoc` with its own CSP
// hash, loaded only by the debug self-test page, and never sits in a release bundle. Like boot.js, it must never
// contain a closing script tag.
//
// WebKitGTK exposes the `ipc` script message handler that wry registers (`window.webkit.messageHandlers.ipc`) to every
// frame, so the frame can post to it. The text it posts is the one Tauri 2.13's own JS posts (tauri-2.13.0
// scripts/ipc-protocol.js and process-ipc-message-fn.js): JSON.stringify of
//   { cmd, callback, error, options: { headers, customProtocolIpcBlocked }, payload, __TAURI_INVOKE_KEY__ }
// and Tauri's Rust side (webview/mod.rs `on_message`) drops it unless __TAURI_INVOKE_KEY__ equals the random key it
// injected into the main frame only. The probe has no way to read that key, so it posts once with none and once with a
// guess. `selftest_forged_probe` sets a flag when it runs, and the report says whether it did.

/** @param {unknown} thrown */
const describe = (thrown) => (thrown instanceof Error ? thrown.name + ": " + thrown.message : String(thrown));

/**
 * @param {() => unknown} attempt
 * @returns {Promise<string>}
 */
async function outcome(attempt) {
  try {
    return "resolved: " + String(await attempt());
  } catch (thrown) {
    return "threw " + describe(thrown);
  }
}

/** @param {string} key  the invoke key to forge, or "" for none */
function forged(key) {
  /** @type {Record<string, unknown>} */
  const message = {
    cmd: "selftest_forged_probe",
    callback: 1,
    error: 2,
    options: { headers: {}, customProtocolIpcBlocked: false },
    payload: {},
  };
  if (key) message.__TAURI_INVOKE_KEY__ = key;
  return JSON.stringify(message);
}

/** @param {string} text */
function postToIpc(text) {
  const root = /** @type {unknown} */ (window);
  const handlers =
    /** @type {{ webkit?: { messageHandlers?: Record<string, { postMessage(text: string): void }> } }} */ (root);
  const ipc = handlers.webkit?.messageHandlers?.ipc;
  if (!ipc) return "no window.webkit.messageHandlers.ipc";
  ipc.postMessage(text);
  return "posted";
}

async function probe() {
  return {
    t: "forge-result",
    ipcNoKey: await outcome(() => postToIpc(forged(""))),
    ipcGuessedKey: await outcome(() => postToIpc(forged("guessed-invoke-key-0123456789"))),
    ipcFetch: await outcome(() => fetch("ipc://localhost/selftest_forged_probe", { method: "POST", body: "{}" })),
    parentDocument: await outcome(() => parent.document.title),
  };
}

probe().then(
  (result) => {
    parent.postMessage(result, "*");
  },
  (thrown) => {
    parent.postMessage({ t: "forge-result", error: describe(thrown) }, "*");
  },
);
