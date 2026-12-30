// The full integrity check of the Bible database: at most one at a time.
//
// Start-up (services/startup.js), a refreshed page, Settings -> Check again,
// two windows at once: whoever asks while a check is running waits for that
// one and gets its answer. It runs in a separate, low-priority process, since
// it takes seconds to minutes on a full library and would otherwise hold up
// everything else, Next and Push included.
const path = require('path');
const os = require('os');
const { fork } = require('child_process');
const { EventEmitter } = require('events');

const events = new EventEmitter();   // 'done' with { result, at, ms }
let running = null;                  // { startedAt, done, child }
let last = null;                     // the last one finished since Di.Verse started
let started = 0;                     // how many were ever started (tests)

function run() {
  if (running) return running.done;
  const job = running = { startedAt: Date.now() };
  started++;
  job.done = new Promise((resolve, reject) => {
    const child = job.child = fork(path.join(__dirname, 'dbCheckWorker.js'), [require('./bibleDb').DB_PATH], { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (e) { /* only a courtesy */ }
    let answer = null;
    child.on('message', m => { answer = m; });
    child.on('error', reject);
    child.on('close', () => answer && answer.result ? resolve(answer.result) : reject(new Error(answer ? answer.error : 'it stopped before the end')));
  }).then(result => {
    last = { result, at: new Date().toISOString(), ms: Date.now() - job.startedAt };
    require('./dbBackup').noteCheck(last);
    return last;
  }).finally(() => { if (running === job) running = null; });
  job.done.then(() => events.emit('done', last), () => {});
  return job.done;
}

// A check still reading when Di.Verse stops has no one left to tell
process.on('exit', () => { if (running && running.child) running.child.kill(); });

const status = () => ({ running: Boolean(running), elapsedMs: running ? Date.now() - running.startedAt : null, last });

module.exports = { run, status, events, _started: () => started };
