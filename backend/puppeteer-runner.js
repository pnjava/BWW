// backend/puppeteer-runner.js
//
// The "actual browser" half of the system. Given a URL on fake-network,
// drive a real (headless) Chromium through the same sequence the content
// script does in the extension: scroll, move mouse, click, scrape.
//
// The module exports a long-lived browser so each job can reuse it rather
// than paying the ~1s cold-start cost of launching Chromium. Workers that
// want a fresh browser can call closeBrowser() + visitProfile() again.

const puppeteer = require('puppeteer');

let browserPromise = null;

// Lazily launches a single shared Chromium. We gate behind a Promise so
// concurrent callers do not each kick off their own launch.
function getBrowser() {
  if (!browserPromise) {
    console.log('[puppeteer] launching Chromium');
    browserPromise = puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
  }
  return browserPromise;
}

// Closes the shared browser. Called by the worker on shutdown so
// Chromium does not linger as an orphaned process.
async function closeBrowser() {
  if (browserPromise) {
    const b = await browserPromise;
    await b.close();
    browserPromise = null;
  }
}

// Visits one fake-network profile and performs the click+scrape sequence.
// Returns { status, name, title }. `status` is one of 'ok' | 'failed'.
async function visitProfile(url) {
  // A hard guardrail — we only ever automate localhost.
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
    console.warn('[puppeteer] refusing non-localhost url:', url);
    return { status: 'failed', name: '', title: '' };
  }

  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    console.log('[puppeteer] goto', url);
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });

    // Distinguish two kinds of "bad" outcome:
    //
    //   a) Server says "try again" (5xx, timeout, network flake). Throw
    //      so BullMQ counts this as a failure and retries with backoff.
    //      This is what /profile/flaky/* is built to demo.
    //
    //   b) Server says "this page is fine, but there is no Connect
    //      button here" (404 profile, or the selectors are missing).
    //      Return 'failed' so the job is marked complete and we move
    //      on — retrying would just hit the same missing element.
    if (response && response.status() >= 500) {
      throw new Error(`upstream ${response.status()} — retryable`);
    }

    const nameEl  = await page.$('[data-test="profile-name"]');
    const titleEl = await page.$('[data-test="profile-title"]');
    const btn     = await page.$('[data-test="connect-btn"]');
    if (!nameEl || !titleEl || !btn) {
      console.warn('[puppeteer] required elements missing on', url);
      return { status: 'failed', name: '', title: '' };
    }

    const name  = (await page.$eval('[data-test="profile-name"]',  el => el.textContent)).trim();
    const title = (await page.$eval('[data-test="profile-title"]', el => el.textContent)).trim();
    console.log('[puppeteer] scraped:', name, '—', title);

    // Human-ish behaviour: jittered pre-wait, 200px scroll, mouse move,
    // click. The randomised timings live here so that changing them only
    // touches one file.
    await sleep(randomBetween(400, 1200));

    console.log('[puppeteer] scrolling 200px');
    await page.evaluate(() => window.scrollBy({ top: 200, behavior: 'smooth' }));
    await sleep(randomBetween(300, 700));

    // page.mouse.move draws a path through N intermediate points with
    // `steps`, which is closer to a real pointer than teleporting.
    const box = await btn.boundingBox();
    if (box) {
      console.log('[puppeteer] moving mouse to button');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    }
    await sleep(randomBetween(150, 400));

    console.log('[puppeteer] clicking Connect');
    await btn.click();

    // fake-network's client script sets data-test-state="connected" on
    // the button once the POST succeeds. Wait for that as proof of life.
    await page.waitForFunction(
      () => document.querySelector('[data-test="connect-btn"]')?.getAttribute('data-test-state') === 'connected',
      { timeout: 3000 }
    );

    return { status: 'ok', name, title };
  } catch (err) {
    console.error('[puppeteer] visit error for', url, err.message);
    return { status: 'failed', name: '', title: '' };
  } finally {
    await page.close().catch(() => {});
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function randomBetween(min, max) { return Math.floor(min + Math.random() * (max - min)); }

module.exports = { visitProfile, closeBrowser };
