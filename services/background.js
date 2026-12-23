// Long work done a little at a time, between answers.
//
// Node does one thing at a time, so building a search index in one go would
// freeze the whole service: no Next, no push, no caption. Work here is given
// as a generator and done in slices of a few milliseconds, one job after
// another (never two side by side, which would double the wait in between),
// and not at all while someone is waiting for a search that reads the Bible
// directly.
const { performance } = require('node:perf_hooks');
const SLICE_MS = 12;
const PAUSE_MS = 8;
const PATIENCE_MS = 1000;     // then on it goes: in non-stop speech someone is always waiting
const AFTER_START_MS = 500;   // let Di.Verse open first

const jobs = [];      // { steps, resolve, reject }
let turning = false, waiting = 0, resting = 0;

function turn() {
  if (!jobs.length) { turning = false; return; }
  if (waiting) {
    if (!resting) resting = performance.now();
    if (performance.now() - resting < PATIENCE_MS) return void setTimeout(turn, PAUSE_MS);
  } else resting = 0;
  const job = jobs[0];
  try {
    const until = performance.now() + SLICE_MS;
    do {
      const step = job.steps.next();
      if (step.done) { jobs.shift(); job.resolve(step.value); break; }
    } while (performance.now() < until);
  } catch (err) { jobs.shift(); job.reject(err); }
  setImmediate(turn);
}

// Does the steps in the background; resolves with what the generator returns
function run(steps) {
  return new Promise((resolve, reject) => {
    jobs.push({ steps, resolve, reject });
    if (!turning) { turning = true; setTimeout(turn, Math.max(0, AFTER_START_MS - process.uptime() * 1000)); }
  });
}

// Work someone is waiting for: background jobs rest until it is done
async function first(work) {
  waiting++;
  try { return await work(); } finally { waiting--; }
}

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

module.exports = { run, first, nextTurn };
