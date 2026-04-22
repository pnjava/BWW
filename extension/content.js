// extension/content.js
//
// Runs on pages matching http://localhost/profile/* (see manifest.json).
// Does the actual DOM work: scrape name + title, simulate a human-ish
// interaction, click the Connect button. Reports back to background.js
// via a one-shot sendResponse.

console.log('[content] loaded on', location.href);

// Listen for 'run' messages from the background worker. We return `true`
// to keep the sendResponse channel open for async work.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== 'run') return;
  console.log('[content] run requested');
  runAction()
    .then(result => sendResponse(result))
    .catch(err => {
      console.error('[content] run error', err);
      sendResponse({ ok: false, error: String(err) });
    });
  return true;
});

// Orchestrates a single profile visit: scrape, scroll, mouseMove, click.
// Returns { ok, name, title } on success or { ok: false } on failure.
async function runAction() {
  const nameEl  = document.querySelector('[data-test="profile-name"]');
  const titleEl = document.querySelector('[data-test="profile-title"]');
  const btn     = document.querySelector('[data-test="connect-btn"]');

  if (!nameEl || !titleEl || !btn) {
    console.warn('[content] required elements missing, failing this visit');
    return { ok: false };
  }

  const name  = nameEl.textContent.trim();
  const title = titleEl.textContent.trim();
  console.log('[content] scraped:', name, '—', title);

  // Small randomised wait before doing anything. Mirrors human reaction time
  // and makes consecutive actions look less scripted when viewed from the
  // page's own analytics (on the fake-network site that's just a console log).
  await sleep(randomBetween(400, 1200));

  // Scroll 200px — just enough to ensure the button is in a realistic viewport
  // position. On the fake-network page there's 1200px of filler below the card.
  console.log('[content] scrolling 200px');
  window.scrollBy({ top: 200, behavior: 'smooth' });
  await sleep(randomBetween(300, 700));

  // Dispatch a synthetic mousemove toward the button before clicking. This is
  // educational: real sites sometimes check for mousemove before click.
  console.log('[content] dispatching mousemove toward button');
  await moveMouseTo(btn);
  await sleep(randomBetween(150, 400));

  console.log('[content] clicking Connect');
  btn.click();

  // Wait briefly for the click handler on the page to toggle the button.
  // The fake-network template sets data-test-state="connected" on success.
  const ok = await waitFor(
    () => btn.getAttribute('data-test-state') === 'connected',
    2000
  );
  if (!ok) {
    console.warn('[content] click did not confirm in time');
    return { ok: false };
  }

  console.log('[content] done');
  return { ok: true, name, title };
}

// Dispatches a short trail of mousemove events ending at the target's
// centre. We approximate a straight line in N steps.
async function moveMouseTo(el) {
  const rect = el.getBoundingClientRect();
  const targetX = rect.left + rect.width  / 2;
  const targetY = rect.top  + rect.height / 2;
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    const x = (targetX * i) / steps;
    const y = (targetY * i) / steps;
    el.dispatchEvent(new MouseEvent('mousemove', {
      clientX: x, clientY: y, bubbles: true
    }));
    await sleep(20);
  }
}

// Polls `predicate` every 50ms until it returns true, or the timeout
// elapses. Returns true/false.
async function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(50);
  }
  return false;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
function randomBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min));
}
