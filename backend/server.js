// backend/server.js
//
// Express HTTP front-end for the backend. Responsibilities:
//   - POST /campaign/start   — accept an uploaded profiles.csv, enqueue the
//                              first N URLs (capped by dailyLimit) as jobs.
//   - GET  /campaign/status  — report {completed, pending, failed} across
//                              the campaign's jobs.
//
// The worker process (worker.js) is what actually does the visiting. Keep
// them separate so the HTTP API stays responsive.

const express = require('express');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { createBullBoard } = require('@bull-board/api');
const { BullMQAdapter } = require('@bull-board/api/bullMQAdapter');
const { ExpressAdapter } = require('@bull-board/express');
const { campaignQueue } = require('./queue');
const { readProfilesCsv } = require('./csv-utils');

const app = express();
const PORT = process.env.PORT || 4000;
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT || 10);

// Mount bull-board at /admin/queues so a human can watch the queue live.
// It shows waiting/active/completed/failed jobs, the exact data payload
// we enqueued, retry attempts, and full error stacks when something
// fails. Much easier to learn queue behaviour from than a JSON status
// endpoint.
const boardAdapter = new ExpressAdapter();
boardAdapter.setBasePath('/admin/queues');
createBullBoard({
  queues: [new BullMQAdapter(campaignQueue)],
  serverAdapter: boardAdapter
});
app.use('/admin/queues', boardAdapter.getRouter());

// Multer writes uploads to disk so we can re-use csv-utils.readProfilesCsv
// rather than re-implementing CSV parsing on a buffer.
const upload = multer({ dest: path.join(__dirname, 'uploads') });

app.use(express.json());

// Simple root — remind the operator what this service is for.
app.get('/', (_req, res) => {
  res.type('text').send(
    'fake-network backend — educational only.\n' +
    '  POST /campaign/start     multipart "file" field with profiles.csv\n' +
    '  GET  /campaign/status    {completed, pending, failed}\n' +
    '  POST /campaign/pause     pause queue\n' +
    '  POST /campaign/resume    resume queue\n' +
    '  GET  /admin/queues       bull-board dashboard (live queue viewer)\n'
  );
});

// POST /campaign/start
// Accepts a multipart/form-data file upload under the field name "file".
// Reads URLs from the CSV, caps at DAILY_LIMIT, and enqueues each URL as
// a BullMQ job. Returns the assigned runId and the number of jobs queued.
app.post('/campaign/start', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'no file uploaded (field name "file")' });

    const urls = readProfilesCsv(req.file.path);
    console.log('[server] uploaded CSV had', urls.length, 'urls');

    // Guardrail — refuse anything that is not a localhost URL. Keeps the
    // tool inside its educational sandbox even if a mis-uploaded file
    // contains outside URLs.
    const safe = urls.filter(u => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u));
    if (safe.length !== urls.length) {
      console.warn('[server] dropped', urls.length - safe.length, 'non-localhost urls');
    }

    const capped = safe.slice(0, DAILY_LIMIT);
    const runId = crypto.randomUUID();

    for (const url of capped) {
      await campaignQueue.add(
        'visit',
        { url, runId },
        { jobId: `${runId}:${Buffer.from(url).toString('base64url')}` }
      );
    }

    res.json({ ok: true, runId, queued: capped.length, dropped: urls.length - capped.length });
  } catch (err) {
    console.error('[server] /campaign/start error', err);
    res.status(500).json({ error: String(err) });
  }
});

// GET /campaign/status
// Reports rough campaign-wide counts. BullMQ gives us queue-wide counts
// out of the box; we surface the three we care about.
app.get('/campaign/status', async (_req, res) => {
  try {
    const counts = await campaignQueue.getJobCounts(
      'completed', 'failed', 'waiting', 'active', 'delayed'
    );
    res.json({
      completed: counts.completed,
      pending:   (counts.waiting || 0) + (counts.active || 0) + (counts.delayed || 0),
      failed:    counts.failed
    });
  } catch (err) {
    console.error('[server] /campaign/status error', err);
    res.status(500).json({ error: String(err) });
  }
});

// POST /campaign/pause   — pause all workers on this queue.
// POST /campaign/resume  — resume them.
// These are cheap because BullMQ handles the state for us; the worker
// stops pulling new jobs without losing in-flight work.
app.post('/campaign/pause', async (_req, res) => {
  await campaignQueue.pause();
  res.json({ ok: true, status: 'paused' });
});
app.post('/campaign/resume', async (_req, res) => {
  await campaignQueue.resume();
  res.json({ ok: true, status: 'running' });
});

app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
  console.log(`[server] daily limit: ${DAILY_LIMIT} jobs per run`);
  console.log(`[server] bull-board: http://localhost:${PORT}/admin/queues`);
});
