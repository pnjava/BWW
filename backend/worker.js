// backend/worker.js
//
// BullMQ worker. Pulls one URL job at a time, hands it to the Puppeteer
// runner, and appends the result to results.csv. Runs as a separate
// process from server.js so the HTTP API stays responsive even while a
// long-running visit is happening.
//
// Start with: `npm run worker` (after Redis + `npm run server`).

const { Worker } = require('bullmq');
const { QUEUE_NAME, makeRedisConnection } = require('./queue');
const { visitProfile, closeBrowser } = require('./puppeteer-runner');
const { appendResult, RESULTS_PATH } = require('./csv-utils');

const DELAY_MIN = Number(process.env.DELAY_MIN || 3000);
const DELAY_MAX = Number(process.env.DELAY_MAX || 7000);

// Post-job delay. We do the wait AFTER processing rather than before so
// that BullMQ's built-in `rateLimit` isn't needed for this simple case:
// a single-concurrency worker that sleeps at the end of each job
// naturally throttles the queue.
async function settleDelay() {
  const ms = Math.floor(DELAY_MIN + Math.random() * (DELAY_MAX - DELAY_MIN));
  console.log('[worker] settling for', ms, 'ms before next job');
  await new Promise(r => setTimeout(r, ms));
}

// The processor function: BullMQ calls this once per job. `job.data` is
// whatever server.js put in when it called queue.add().
async function processJob(job) {
  const { url } = job.data;
  console.log('[worker] processing job', job.id, '→', url);

  const result = await visitProfile(url);
  const row = {
    url,
    name: result.name,
    title: result.title,
    status: result.status,
    timestamp: new Date().toISOString()
  };
  appendResult(RESULTS_PATH, row);
  console.log('[worker] appended result', row.status, 'for', url);

  await settleDelay();
  return row;
}

// concurrency: 1 so visits happen one at a time — easier to watch and
// learn from. Bump this later once you're comfortable.
const worker = new Worker(QUEUE_NAME, processJob, {
  connection: makeRedisConnection(),
  concurrency: 1
});

worker.on('completed', (job, ret) => {
  console.log('[worker] completed', job.id, '→', ret.status);
});
// Fires for every retry as well as final failure. We only write a CSV
// row once all attempts are exhausted, so a single URL contributes at
// most one row whether it succeeded after a retry or gave up.
worker.on('failed', (job, err) => {
  if (!job) return;
  const attemptsMade = job.attemptsMade;
  const attemptsMax  = job.opts.attempts || 1;
  console.error(`[worker] failed ${job.id} attempt ${attemptsMade}/${attemptsMax}: ${err.message}`);
  if (attemptsMade >= attemptsMax) {
    console.error('[worker] all attempts exhausted for', job.data.url);
    appendResult(RESULTS_PATH, {
      url: job.data.url,
      name: '',
      title: '',
      status: 'failed',
      timestamp: new Date().toISOString()
    });
  }
});
worker.on('ready', () => {
  console.log('[worker] ready, listening for jobs on', QUEUE_NAME);
});

// Graceful shutdown — close the shared Puppeteer browser and drain the
// Worker before exiting.
async function shutdown() {
  console.log('[worker] shutting down');
  await worker.close();
  await closeBrowser();
  process.exit(0);
}
process.on('SIGINT',  shutdown);
process.on('SIGTERM', shutdown);
