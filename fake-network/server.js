// fake-network/server.js
//
// A tiny Express app that pretends to be a social network, for use as a
// practice target by the automation code in ../extension and ../backend.
// Nothing real is contacted — this server only serves localhost pages.

const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// A fixed seed of 5 fake profiles. Keeps the data deterministic so that
// automation runs are reproducible for learning purposes.
const PROFILES = [
  { id: 1, name: 'Ada Lovelace',    title: 'Analytical Engine Engineer at Difference Co' },
  { id: 2, name: 'Grace Hopper',    title: 'Compiler Pioneer at NavyLabs' },
  { id: 3, name: 'Alan Turing',     title: 'Cryptanalyst at Bletchley Works' },
  { id: 4, name: 'Katherine Johnson', title: 'Orbital Mechanics Lead at SpaceCo' },
  { id: 5, name: 'Linus Torvalds',  title: 'Kernel Maintainer at PenguinOS' }
];

// Renders a single profile page using the HTML template. We inline the
// profile's name/title so the template stays static and selectors live on
// stable [data-test="..."] attributes.
function renderProfilePage(profile) {
  const template = fs.readFileSync(
    path.join(__dirname, 'views', 'profile-template.html'),
    'utf8'
  );
  return template
    .replace('{{NAME}}', profile.name)
    .replace('{{TITLE}}', profile.title)
    .replace('{{ID}}', String(profile.id));
}

// Index route — lists all fake profiles so a human can eyeball them.
app.get('/', (_req, res) => {
  const links = PROFILES
    .map(p => `<li><a href="/profile/${p.id}">${p.name}</a></li>`)
    .join('');
  res.send(`
    <!doctype html>
    <html><head><title>fake-network</title></head>
    <body>
      <h1>fake-network (local practice site)</h1>
      <p>This is a local-only sandbox. None of these people are real.</p>
      <ul>${links}</ul>
    </body></html>
  `);
});

// Profile route — the actual automation target.
app.get('/profile/:id', (req, res) => {
  const id = Number(req.params.id);
  const profile = PROFILES.find(p => p.id === id);
  if (!profile) {
    return res.status(404).send('<h1>404 — no such fake profile</h1>');
  }
  res.type('html').send(renderProfilePage(profile));
});

// Flaky profile route — deliberately fails ~50% of the time with a 500
// error. Use this to watch BullMQ retries in bull-board: hit
// /profile/flaky/1, and the worker will retry with exponential backoff
// (attempts=2, delay=2s — see backend/queue.js). When the retry wins
// the job flips green in the "Completed" tab.
app.get('/profile/flaky/:id', (req, res) => {
  const id = Number(req.params.id);
  const profile = PROFILES.find(p => p.id === id);
  if (!profile) {
    return res.status(404).send('<h1>404 — no such fake profile</h1>');
  }
  if (Math.random() < 0.5) {
    console.log(`[fake-network] flaky profile ${id} → 500 (for retry demo)`);
    return res.status(500).send('<h1>500 — flaky, try again</h1>');
  }
  console.log(`[fake-network] flaky profile ${id} → 200`);
  res.type('html').send(renderProfilePage(profile));
});

// Receives "Connect" button clicks from the client-side JS on the profile
// page. Kept intentionally trivial: we just log it and echo back success.
// Real automation learners can watch this log to confirm their code worked.
app.post('/api/connect/:id', express.json(), (req, res) => {
  const id = Number(req.params.id);
  console.log(`[fake-network] received connect for profile ${id}`);
  res.json({ ok: true, id, at: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`[fake-network] listening on http://localhost:${PORT}`);
  console.log(`[fake-network] try http://localhost:${PORT}/profile/1`);
});
