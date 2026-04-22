// extension/popup.js
//
// Controls the popup UI. This script lives in the popup document, so it
// cannot itself queue or process URLs — instead it sends messages to the
// background service worker which owns all the state.

const $urls     = document.getElementById('urls');
const $counter  = document.getElementById('counter');
const $status   = document.getElementById('status');
const $failed   = document.getElementById('failed');
const $start    = document.getElementById('start');
const $pause    = document.getElementById('pause');
const $reset    = document.getElementById('reset');
const $options  = document.getElementById('options');

// Sends a typed message to the background worker and returns the reply.
// Wrapping this avoids a lot of Promise-boilerplate at call sites.
function send(type, payload = {}) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type, ...payload }, reply => resolve(reply));
  });
}

// Re-reads state from the background worker and paints the UI. Called
// whenever a button is pressed and once per second while the popup is
// open so the counter stays fresh.
async function refresh() {
  const s = await send('status');
  if (!s || !s.ok) return;
  const total = s.completed + s.failed + s.pending;
  $counter.textContent = `${s.completed}/${total}`;
  $status.textContent  = s.status;
  $failed.textContent  = s.failed;
}

// Pre-fill the textarea with the 5 fake-network URLs so the user can hit
// Start immediately after loading the extension.
$urls.value = [1, 2, 3, 4, 5]
  .map(i => `http://localhost:3000/profile/${i}`)
  .join('\n');

$start.addEventListener('click', async () => {
  const urls = $urls.value
    .split('\n')
    .map(s => s.trim())
    .filter(Boolean);
  console.log('[popup] start with', urls.length, 'urls');
  await send('start', { urls });
  refresh();
});

$pause.addEventListener('click', async () => {
  console.log('[popup] pause');
  await send('pause');
  refresh();
});

$reset.addEventListener('click', async () => {
  console.log('[popup] reset');
  await send('reset');
  refresh();
});

$options.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

refresh();
setInterval(refresh, 1000);
