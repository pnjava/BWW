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
const $download = document.getElementById('download');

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

// Builds a CSV from the results array in background storage and triggers
// a download. We use a Blob URL + a synthetic <a download> click instead
// of chrome.downloads on purpose: the Blob approach needs zero extra
// permissions, which keeps the learning surface small. If you later want
// custom save paths or download progress, switch to chrome.downloads
// (add "downloads" to manifest permissions, then
// `chrome.downloads.download({url, filename})`).
function resultsToCsv(results) {
  const header = 'url,name,title,status,timestamp';
  const esc = v => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  };
  const rows = results.map(r =>
    [r.url, esc(r.name), esc(r.title), r.status, r.timestamp].join(',')
  );
  return [header, ...rows].join('\n') + '\n';
}

$download.addEventListener('click', async () => {
  const s = await send('status');
  if (!s || !s.ok) return;
  const csv = resultsToCsv(s.results || []);
  console.log('[popup] downloading', (s.results || []).length, 'rows');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `results-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

refresh();
setInterval(refresh, 1000);
