// extension/options.js
//
// Loads the current settings from chrome.storage.local into the form and
// writes them back on Save. Kept deliberately minimal — no framework.

const $delayMin    = document.getElementById('delayMin');
const $delayMax    = document.getElementById('delayMax');
const $dailyLimit  = document.getElementById('dailyLimit');
const $save        = document.getElementById('save');
const $saved       = document.getElementById('saved');

const DEFAULTS = { delayMin: 3000, delayMax: 7000, dailyLimit: 10 };

// Called on page load. Pulls the settings blob out of storage and paints
// it into the inputs. Falls back to DEFAULTS for first-run.
async function load() {
  const { settings = DEFAULTS } = await chrome.storage.local.get(['settings']);
  $delayMin.value   = settings.delayMin;
  $delayMax.value   = settings.delayMax;
  $dailyLimit.value = settings.dailyLimit;
}

// Validates + persists the settings. We clamp negatives to 0 and ensure
// delayMax >= delayMin so the background's randomBetween cannot produce
// nonsense intervals.
$save.addEventListener('click', async () => {
  const next = {
    delayMin:   Math.max(0, Number($delayMin.value)   || 0),
    delayMax:   Math.max(0, Number($delayMax.value)   || 0),
    dailyLimit: Math.max(1, Number($dailyLimit.value) || 1)
  };
  if (next.delayMax < next.delayMin) next.delayMax = next.delayMin;

  await chrome.storage.local.set({ settings: next });
  console.log('[options] saved', next);
  $saved.textContent = 'saved';
  setTimeout(() => ($saved.textContent = ''), 1500);
});

load();
