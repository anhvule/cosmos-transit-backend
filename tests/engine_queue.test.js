const path = require('path');
const realPython = path.join(__dirname, '..', '.venv', 'bin', 'python');
process.env.PYTHON_BIN = realPython;
process.env.ENGINE_CONCURRENCY = '1';

jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  return { ...actual, execFile: jest.fn(actual.execFile) };
});

const http = require('http');
const { execFile } = require('child_process');
const { createQueue, engineConcurrency, MAX_WAITING } = require('../services/engine-queue');
const bridge = require('../services/astrology_kerykeion_bridge');

const BIRTH = {
  birthDate: '1987-03-14', birthTime: '04:37', latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris',
};
const tick = () => new Promise(resolve => setImmediate(resolve));

/** A task that finishes when told to; records when it starts. */
function manualTask(started, name) {
  const task = () => {
    started.push(name);
    return new Promise((resolve, reject) => { Object.assign(task, { resolve, reject }); });
  };
  return task;
}

describe('createQueue', () => {
  test('runs at most `concurrency` tasks, the rest in call order', async () => {
    const { run, waiting } = createQueue(2);
    const started = [];
    const tasks = ['a', 'b', 'c', 'd'].map(n => manualTask(started, n));
    const results = tasks.map(t => run(t));
    await tick();
    expect(started).toEqual(['a', 'b']);
    expect(waiting()).toBe(2);

    tasks[1].resolve('B');
    expect(await results[1]).toBe('B');
    await tick();
    expect(started).toEqual(['a', 'b', 'c']);

    tasks[0].resolve(); tasks[2].resolve();
    await tick(); await tick();
    expect(started).toEqual(['a', 'b', 'c', 'd']);
    tasks[3].resolve();
    await Promise.all(results);
    expect(waiting()).toBe(0);
  });

  test('a failed or throwing task frees its slot', async () => {
    const { run } = createQueue(1);
    await expect(run(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(run(() => { throw new Error('y'); })).rejects.toThrow('y');
    expect(await run(async () => 'ok')).toBe('ok');
  });

  test('a freed slot cannot be taken twice', async () => {
    const { run } = createQueue(1);
    const started = [];
    const tasks = ['a', 'b', 'c'].map(n => manualTask(started, n));
    const first = run(tasks[0]);
    const second = run(tasks[1]);
    await tick();
    tasks[0].resolve();
    await first;
    const third = run(tasks[2]); // arrives just as the slot is handed over
    await tick();
    expect(started).toEqual(['a', 'b']);
    tasks[1].resolve(); await second; await tick();
    tasks[2].resolve(); await third;
  });
});

test.each([['1', 1], [' 4 ', 4]])('ENGINE_CONCURRENCY %p -> %p', (raw, n) => {
  expect(engineConcurrency(raw)).toBe(n);
});
test.each([undefined, '', '0', '-1', '1.5', 'abc'])('ENGINE_CONCURRENCY %p -> one per CPU', raw => {
  expect(engineConcurrency(raw)).toBe(require('os').availableParallelism());
});

describe('getReportsForDates (real engine)', () => {
  beforeEach(() => execFile.mockClear());

  test('equals one call per date, using one process', async () => {
    const dates = ['2026-02-28', '2026-03-01', '2026-09-15', '2027-01-01'];
    const reports = await bridge.getReportsForDates(BIRTH, dates);
    expect(execFile).toHaveBeenCalledTimes(1);
    expect([...reports.keys()]).toEqual(dates);
    for (const date of dates) {
      const single = await bridge.getNatalTransitsAndReport(BIRTH, date);
      expect(single.transitEvents.length).toBeGreaterThan(0);
      expect(reports.get(date)).toEqual(single);
    }
  }, 30000);

  test('one failing date fails the call', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(bridge.getReportsForDates(BIRTH, ['2026-03-01', '2026-02-30'])).rejects.toThrow(/exit 1/);
    jest.restoreAllMocks();
  }, 30000);
});

describe('the server when busy', () => {
  const app = require('../server');
  let server;
  let finish;
  let live;
  let peak;
  beforeAll(async () => {
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    finish = []; live = 0; peak = 0;
    execFile.mockImplementation((bin, args, opts, cb) => {
      live++; peak = Math.max(peak, live);
      finish.push(() => { live--; cb(new Error('stopped'), '', ''); });
      return { stdin: { write() {}, end() {} } };
    });
  });
  afterAll(() => new Promise(resolve => server.close(resolve)));

  const post = (route, body) => fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  test('one process at a time, then 503 without using the daily budget', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const reading = () => post('/api/career', { name: 'T', ...BIRTH, transitDate: '2026-05-17' });
    const accepted = [];
    for (let i = 0; i < MAX_WAITING + 1; i++) {
      accepted.push(reading());
      await new Promise(resolve => setTimeout(resolve, 15));
    }

    const refused = await reading();
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('30');
    expect(refused.headers.get('ratelimit-remaining')).toBeNull();
    expect((await refused.json()).error).toMatch(/busy/);

    // Routes that never start Python still answer.
    const free = await post('/api/essence-cycle', { full_name: 'Test Person', dob: '1990-01-01', start_year: 2026 });
    expect(free.status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${server.address().port}/health`)).status).toBe(200);

    let done = false;
    const all = Promise.all(accepted).then(r => { done = true; return r; });
    while (!done) {
      while (finish.length) finish.shift()();
      await tick();
    }
    const statuses = (await all).map(r => r.status);
    expect(statuses).toEqual(Array(MAX_WAITING + 1).fill(500)); // ran, and got the fake failure
    expect(peak).toBe(1);
    jest.restoreAllMocks();
  }, 20000);
});
