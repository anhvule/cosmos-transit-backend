// Limits how many Python engine processes run at once; the rest wait their turn.
//
// A process spends nearly all its time starting up on the CPU, so on a small
// server running many together only makes each slower, until all of them pass
// their timeout. A process's timeout starts when it starts, not while it waits.

const os = require('os');

const MAX_WAITING = 15;

// ENGINE_CONCURRENCY, or one process per CPU when unset or invalid.
function engineConcurrency(raw) {
  return /^[1-9]\d{0,2}$/.test(String(raw ?? '').trim()) ? Number(raw) : os.availableParallelism();
}

function createQueue(concurrency) {
  const waiting = [];
  let running = 0;

  /** Run `task` (a function returning a promise) once a slot is free, in call order. */
  async function run(task) {
    if (running >= concurrency) await new Promise(resolve => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next in line, so no newcomer can jump in.
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  }

  return { run, waiting: () => waiting.length };
}

const queue = createQueue(engineConcurrency(process.env.ENGINE_CONCURRENCY));

// POST routes that never call the engine.
const ENGINE_FREE = /^\/(essence-cycle|favourites)(\/|$)/i;

/** Answer 503 at once when the queue is too long to be worth joining. Mount at /api. */
function refuseWhenBusy(req, res, next) {
  if (req.method !== 'POST' || ENGINE_FREE.test(req.path) || queue.waiting() < MAX_WAITING) return next();
  res.set('Retry-After', '30');
  res.status(503).json({ error: 'The server is busy. Please try again in a moment.' });
}

module.exports = { runEngine: queue.run, refuseWhenBusy, createQueue, engineConcurrency, MAX_WAITING };
