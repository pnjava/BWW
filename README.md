# Web Automation Practice Lab

A sandbox for learning **Chrome Extensions (Manifest V3)**, **Puppeteer**, and
**job queues (BullMQ)**. Everything in this repo targets a **local fake website**
that ships in this repo (`fake-network/`). Nothing here touches any real
third-party service.

## ⚠️ Safety & Scope

- This project is **educational only**.
- All automation code targets `http://localhost:3000/profile/*` — pages served
  by the Express app in `fake-network/`.
- Selectors use `[data-test="..."]` attributes that **only exist on the fake
  site**. They will not match anything on any real website.
- Do **not** repoint these tools at any site you do not own or have explicit
  written permission to automate. Doing so is likely a violation of the target
  site's Terms of Service and may be illegal in your jurisdiction.
- There is no code in this repository that references LinkedIn, Twitter/X,
  Facebook, Instagram, or any other real network, by design.

## Project layout

```
BWW/
├── README.md                  # This file
├── profiles.csv               # 5 test URLs on localhost
├── results.csv                # Output: url, name, title, status, timestamp
├── fake-network/              # SHARED: local Express target site
├── extension/                 # VERSION A: Chrome MV3 extension
└── backend/                   # VERSION B: Node + BullMQ + Puppeteer
```

## Learning goals

1. **Chrome Extension MV3** — service workers, message passing, `chrome.storage`,
   content scripts, popup + options pages.
2. **Puppeteer** — driving a real Chromium headlessly, human-like interactions
   (mouse move, scroll, randomised delays).
3. **Job queues (BullMQ)** — why a persistent queue beats `setInterval` for
   reliability, retries, and observability.

## Quick start

```bash
# 1. Start the fake target site
cd fake-network && npm install && npm start
# → serves http://localhost:3000/profile/1 .. /profile/5

# 2a. VERSION A — load the extension
#     Chrome → chrome://extensions → "Load unpacked" → select ./extension

# 2b. VERSION B — run the backend
cd backend && npm install
# Requires a local Redis (e.g. `docker run -p 6379:6379 redis:7`)
npm run server   # Express on :4000
npm run worker   # BullMQ worker in a second terminal
```

## Data contract

Both versions read the same `profiles.csv` and append to the same
`results.csv` shape, so you can A/B the two approaches:

- **Input** `profiles.csv`: one column `url`.
- **Output** `results.csv`: `url,name,title,status,timestamp`.
  - `status` is one of `ok`, `failed`, `skipped`.

## Throttle & limits

- Each run caps at **10 actions** (configurable).
- Random delay of **3–7 seconds** between actions (configurable).
- Both versions support pause / resume.

## Observability: bull-board

Once the backend is running, visit **`http://localhost:4000/admin/queues`**.
You get a live view of every job: waiting / active / completed / failed,
full payload, retry attempts, and stack traces on failure. This is the
fastest way to build intuition for how BullMQ behaves under retries and
backoff.

## Retry demo (BullMQ attempts + exponential backoff)

`fake-network` exposes a `/profile/flaky/:id` route that returns HTTP 500
roughly 50% of the time. Use it to watch retries:

1. Create a flaky CSV:
   ```
   echo "url" > flaky.csv
   for i in 1 2 3 4 5; do
     echo "http://localhost:3000/profile/flaky/$i" >> flaky.csv
   done
   ```
2. Start backend + worker, then submit:
   ```
   curl -F file=@flaky.csv http://localhost:4000/campaign/start
   ```
3. Open `http://localhost:4000/admin/queues`. Jobs that fail on the
   first attempt sit in **Delayed** for ~2s (the exponential backoff
   from `backend/queue.js`), then re-enter **Active**. If the second
   attempt wins, the job moves to **Completed**; otherwise it moves to
   **Failed** and the worker writes a single `failed` row to
   `results.csv` (see the `failed` event handler in `backend/worker.js`).

`attempts` and `backoff` are configured centrally in `backend/queue.js`
under `defaultJobOptions`.

## Tests

Unit tests for the CSV helpers live under `backend/__tests__/`:

```
cd backend && npm test
```

They cover header creation, comma/quote escaping, and multi-row
appends. Small pure-I/O helpers are a good first place to grow a test
suite from.

## Download results.csv from the extension

The extension popup has a **Download results.csv** button that builds a
Blob from the in-memory results array (in `chrome.storage.local`) and
triggers a browser download. No extra manifest permission required —
we deliberately avoid `chrome.downloads` here to keep the permission
surface small. See the comment in `extension/popup.js` for the upgrade
path if you want custom save paths or download progress.
