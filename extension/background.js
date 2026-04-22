// extension/background.js
//
// MV3 service worker. Owns the queue of URLs, the run counter, and the
// pause/resume state. All state lives in chrome.storage.local so it
// survives the worker being killed (MV3 service workers are ephemeral and
// can be shut down at any time by Chrome).
//
// IMPORTANT MV3 NOTE:
//   You CANNOT use setInterval or long-running timers in a MV3 service
//   worker reliably — the worker is unloaded after ~30s of inactivity. We
//   use chrome.alarms for the "tick" instead, because alarms wake the
//   worker back up.

const STORAGE_KEYS = {
  queue:     'queue',        // array of URL strings still to process
  completed: 'completed',    // number of successful actions this run
  failed:    'failed',       // number of failures this run
  status:    'status',       // 'idle' | 'running' | 'paused'
  results:   'results',      // array of {url,name,title,status,timestamp}
  settings:  'settings'      // {delayMin, delayMax, dailyLimit}
};

const DEFAULT_SETTINGS = {
  delayMin:   3000,   // ms, minimum wait between actions
  delayMax:   7000,   // ms, maximum wait between actions
  dailyLimit: 10      // max actions per run
};

// Convenience wrapper so the rest of the file can use async/await against
// chrome.storage.local, which is callback-based in the raw API.
async function storageGet(keys) {
  return new Promise(resolve =>
    chrome.storage.local.get(keys, result => resolve(result))
  );
}
async function storageSet(obj) {
  return new Promise(resolve =>
    chrome.storage.local.set(obj, () => resolve())
  );
}

// Runs once when the extension is first installed OR updated. We seed
// default settings so options.html has something to render on first load.
chrome.runtime.onInstalled.addListener(async () => {
  console.log('[bg] onInstalled — seeding defaults');
  const existing = await storageGet([STORAGE_KEYS.settings]);
  if (!existing.settings) {
    await storageSet({ [STORAGE_KEYS.settings]: DEFAULT_SETTINGS });
  }
  await storageSet({
    [STORAGE_KEYS.status]: 'idle',
    [STORAGE_KEYS.queue]: [],
    [STORAGE_KEYS.completed]: 0,
    [STORAGE_KEYS.failed]: 0,
    [STORAGE_KEYS.results]: []
  });
});

// Message dispatcher. popup.js sends {type:'start'|'pause'|'reset'|'status'}
// and we respond accordingly. We return `true` from the listener so Chrome
// keeps the sendResponse channel alive for our async work.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  console.log('[bg] message received:', msg);
  (async () => {
    try {
      if (msg.type === 'start')  sendResponse(await handleStart(msg.urls));
      if (msg.type === 'pause')  sendResponse(await handlePause());
      if (msg.type === 'reset')  sendResponse(await handleReset());
      if (msg.type === 'status') sendResponse(await handleStatus());
    } catch (err) {
      console.error('[bg] message error', err);
      sendResponse({ ok: false, error: String(err) });
    }
  })();
  return true;
});

// Enqueues the URLs from the popup and kicks off the first tick. We use a
// chrome.alarms-based tick rather than setTimeout because the service
// worker may be killed between ticks; alarms wake it back up.
async function handleStart(urls) {
  console.log('[bg] start with', urls?.length, 'urls');
  if (!Array.isArray(urls) || urls.length === 0) {
    return { ok: false, error: 'no urls' };
  }
  const { settings = DEFAULT_SETTINGS } = await storageGet([STORAGE_KEYS.settings]);
  const capped = urls.slice(0, settings.dailyLimit);

  await storageSet({
    [STORAGE_KEYS.queue]: capped,
    [STORAGE_KEYS.completed]: 0,
    [STORAGE_KEYS.failed]: 0,
    [STORAGE_KEYS.status]: 'running',
    [STORAGE_KEYS.results]: []
  });

  // Fire almost immediately for the first URL. Subsequent ticks schedule
  // themselves with a random 3–7s delay.
  chrome.alarms.create('tick', { when: Date.now() + 500 });
  return { ok: true, queued: capped.length };
}

async function handlePause() {
  console.log('[bg] pause');
  await storageSet({ [STORAGE_KEYS.status]: 'paused' });
  chrome.alarms.clear('tick');
  return { ok: true };
}

async function handleReset() {
  console.log('[bg] reset');
  chrome.alarms.clear('tick');
  await storageSet({
    [STORAGE_KEYS.queue]: [],
    [STORAGE_KEYS.completed]: 0,
    [STORAGE_KEYS.failed]: 0,
    [STORAGE_KEYS.status]: 'idle',
    [STORAGE_KEYS.results]: []
  });
  return { ok: true };
}

async function handleStatus() {
  const data = await storageGet([
    STORAGE_KEYS.queue,
    STORAGE_KEYS.completed,
    STORAGE_KEYS.failed,
    STORAGE_KEYS.status,
    STORAGE_KEYS.results,
    STORAGE_KEYS.settings
  ]);
  return {
    ok: true,
    status:    data.status    || 'idle',
    pending:   (data.queue || []).length,
    completed: data.completed || 0,
    failed:    data.failed    || 0,
    results:   data.results   || [],
    settings:  data.settings  || DEFAULT_SETTINGS
  };
}

// The alarm handler is the "event loop" for the extension. Each fire:
//   1. pulls the next URL off the queue,
//   2. opens it in a tab,
//   3. asks the content script to perform the action,
//   4. records the result,
//   5. schedules the next tick with a random delay.
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'tick') return;
  console.log('[bg] tick fired');

  const state = await storageGet([
    STORAGE_KEYS.queue,
    STORAGE_KEYS.status,
    STORAGE_KEYS.completed,
    STORAGE_KEYS.failed,
    STORAGE_KEYS.results,
    STORAGE_KEYS.settings
  ]);

  if (state.status !== 'running') {
    console.log('[bg] not running (status =', state.status, '), skipping tick');
    return;
  }
  const queue = state.queue || [];
  if (queue.length === 0) {
    console.log('[bg] queue empty — marking idle');
    await storageSet({ [STORAGE_KEYS.status]: 'idle' });
    return;
  }

  const settings = state.settings || DEFAULT_SETTINGS;
  const [nextUrl, ...rest] = queue;
  await storageSet({ [STORAGE_KEYS.queue]: rest });

  const result = await processOne(nextUrl);
  console.log('[bg] processed', nextUrl, '→', result.status);

  const completed = (state.completed || 0) + (result.status === 'ok'     ? 1 : 0);
  const failed    = (state.failed    || 0) + (result.status === 'failed' ? 1 : 0);
  const results   = [...(state.results || []), result];

  await storageSet({
    [STORAGE_KEYS.completed]: completed,
    [STORAGE_KEYS.failed]:    failed,
    [STORAGE_KEYS.results]:   results
  });

  // Schedule the next tick with a randomised delay so consecutive actions
  // do not fire on a perfectly predictable schedule.
  const wait = randomBetween(settings.delayMin, settings.delayMax);
  console.log('[bg] next tick in', wait, 'ms');
  chrome.alarms.create('tick', { when: Date.now() + wait });
});

// Opens a tab at `url`, waits for the tab to finish loading, then sends a
// 'run' message to the content script. The content script does the actual
// DOM work and returns {status, name, title}.
async function processOne(url) {
  const timestamp = new Date().toISOString();
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    await waitForTabComplete(tab.id);

    const response = await chrome.tabs.sendMessage(tab.id, { type: 'run' });
    // Leave the tab open briefly so a human watching can see the change,
    // then close to keep the browser tidy.
    setTimeout(() => chrome.tabs.remove(tab.id).catch(() => {}), 1500);

    if (response && response.ok) {
      return { url, name: response.name, title: response.title, status: 'ok', timestamp };
    }
    return { url, name: '', title: '', status: 'failed', timestamp };
  } catch (err) {
    console.error('[bg] processOne error for', url, err);
    return { url, name: '', title: '', status: 'failed', timestamp };
  }
}

// Resolves when the given tab reports status === 'complete'.
function waitForTabComplete(tabId) {
  return new Promise((resolve) => {
    function listener(updatedId, info) {
      if (updatedId === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function randomBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min));
}
