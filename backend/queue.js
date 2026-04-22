// backend/queue.js
//
// Central place where we construct the BullMQ Queue and the shared Redis
// connection. Both server.js (which enqueues) and worker.js (which consumes)
// import from here so they agree on the queue name and connection string.
//
// ────────────────────────────────────────────────────────────────────────
// Why BullMQ instead of `setInterval`?
// ────────────────────────────────────────────────────────────────────────
// A naive implementation could look like:
//
//     setInterval(processNextUrl, 5000);
//
// That falls over in a surprising number of ways once you try to run it
// for real:
//
//   1. Persistence. If the Node process restarts (crash, deploy, OOM),
//      every in-flight and pending URL is lost. BullMQ stores jobs in
//      Redis, so a restart just resumes where it left off.
//
//   2. Retries & backoff. If a job throws (e.g. Puppeteer timeout), you
//      want to retry with exponential backoff, maybe a few times, and
//      then move the job to a "failed" set for inspection. BullMQ gives
//      you `attempts` + `backoff` options for free.
//
//   3. Rate limiting. BullMQ lets you declare "at most N jobs per M
//      seconds" as a queue-level policy, which is exactly the kind of
//      throttle we want for scraping. With setInterval you hand-roll
//      this and get it subtly wrong.
//
//   4. Concurrency. Want 3 Puppeteer browsers running in parallel? A
//      BullMQ Worker takes a `concurrency` option. With setInterval you
//      are writing your own worker pool.
//
//   5. Observability. Jobs have lifecycle events (`completed`, `failed`,
//      `stalled`, `progress`) and can be inspected with bull-board or
//      similar dashboards. Hard to do with a bare timer.
//
//   6. Cross-process. The HTTP server and the worker can live in
//      separate processes (or even separate machines). setInterval forces
//      them into the same process.
//
// None of this is magic — you could build it yourself — but BullMQ bakes
// it all in on top of Redis, and the API surface is small.
// ────────────────────────────────────────────────────────────────────────

const { Queue } = require('bullmq');
const IORedis = require('ioredis');

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

// BullMQ requires `maxRetriesPerRequest: null` for blocking commands used
// by the Worker. We share one connection factory across files for clarity.
function makeRedisConnection() {
  return new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
}

const QUEUE_NAME = 'fake-network-campaign';

// The queue we enqueue jobs into. Each job represents one URL to visit.
// Data shape: { url: string, runId: string }.
const campaignQueue = new Queue(QUEUE_NAME, {
  connection: makeRedisConnection(),
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 500,
    removeOnFail: 500
  }
});

module.exports = {
  QUEUE_NAME,
  campaignQueue,
  makeRedisConnection
};
