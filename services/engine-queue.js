// Limits how many Python engine processes run at once; the rest wait their turn.
//
// A process spends nearly all its time starting up on the CPU, so on a small
// server running many together only makes each slower, until all of them pass
// their timeout. A process's timeout starts when it starts, not while it waits.

const { AsyncLocalStorage } = require('async_hooks');
const os = require('os');

const MAX_WAITING = 15;

// ENGINE_CONCURRENCY, or one process per CPU when unset or invalid.
function engineConcurrency(raw) {
  return /^[1-9]\d{0,2}$/.test(String(raw ?? '').trim()) ? Number(raw) : os.availableParallelism();
}

const abandoned = () => new Error('Client disconnected');

function createQueue(concurrency) {
  const waiting = [];
  let running = 0;

  /** Wait in line. Aborting `signal` gives up the place and rejects. */
  function waitTurn(signal) {
    return new Promise((resolve, reject) => {
      const leave = () => {
        waiting.splice(waiting.indexOf(turn), 1);
        reject(abandoned());
      };
      const turn = () => {
        signal?.removeEventListener('abort', leave);
        resolve();
      };
      waiting.push(turn);
      signal?.addEventListener('abort', leave, { once: true });
    });
  }

  /** Run `task` (a function returning a promise) once a slot is free, in call order. */
  async function run(task, signal) {
    if (signal?.aborted) throw abandoned();
    if (running >= concurrency) await waitTurn(signal);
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

// The current request's AbortSignal, so engine calls deep inside a handler know
// when nobody is waiting for the answer any more.
const requestSignal = new AsyncLocalStorage();
const runEngine = task => queue.run(task, requestSignal.getStore());

const queue = createQueue(engineConcurrency(process.env.ENGINE_CONCURRENCY));

// POST routes that never call the engine.
const ENGINE_FREE = /^\/(essence-cycle|favourites)(\/|$)/i;

/**
 * Mount at /api. Answers 503 at once when the queue is too long to be worth
 * joining; otherwise takes the request out of the queue if its client leaves.
 */
function guardEngine(req, res, next) {
  if (req.method !== 'POST' || ENGINE_FREE.test(req.path)) return next();
  if (queue.waiting() >= MAX_WAITING) {
    res.set('Retry-After', '60');
    return res.status(503).json({ error: 'The server is busy. Please try again in a minute.' });
  }
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  requestSignal.run(controller.signal, next);
}

module.exports = { runEngine, guardEngine, createQueue, engineConcurrency, MAX_WAITING };
