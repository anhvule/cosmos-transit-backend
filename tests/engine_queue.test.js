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

  test('aborting gives up a waiting place, but not a running task', async () => {
    const { run, waiting } = createQueue(1);
    const started = [];
    const tasks = ['a', 'b', 'c'].map(n => manualTask(started, n));
    const [leaveA, leaveB] = [new AbortController(), new AbortController()];
    const results = [run(tasks[0], leaveA.signal), run(tasks[1], leaveB.signal), run(tasks[2])];
    await tick();
    leaveB.abort();
    await expect(results[1]).rejects.toThrow('Client disconnected');
    expect(waiting()).toBe(1);
    leaveA.abort();
    tasks[0].resolve('A');
    expect(await results[0]).toBe('A');
    await tick();
    expect(started).toEqual(['a', 'c']);
    await expect(run(tasks[1], leaveB.signal)).rejects.toThrow('Client disconnected');
    tasks[2].resolve();
    await results[2];
    expect(await run(async () => 'free again')).toBe('free again');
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
      return { stdin: { on() {}, write() {}, end() {} } };
    });
  });
  afterAll(() => new Promise(resolve => server.close(resolve)));

  const post = (route, body, signal) => fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  test('one process at a time, then 503 without using the daily budget', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    // Both engine scripts share the queue.
    let sent = 0;
    const reading = () => (sent++ % 2
      ? post('/api/yearly-summary', { name: 'T', ...BIRTH, year: 2026 })
      : post('/api/career', { name: 'T', ...BIRTH, transitDate: '2026-05-17' }));
    const accepted = [];
    for (let i = 0; i < MAX_WAITING + 1; i++) {
      accepted.push(reading());
      await new Promise(resolve => setTimeout(resolve, 15));
    }

    const refused = await reading();
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(refused.headers.get('ratelimit-remaining')).toBeNull();
    expect((await refused.json()).error).toMatch(/busy/);

    // Routes that never start Python still answer.
    const free = await post('/api/essence-cycle', { full_name: 'Test Person', dob: '1990-01-01', start_year: 2026 });
    expect(free.status).toBe(200);
    for (const route of ['/health', '/api/favourites?userKey=busy-test']) {
      expect((await fetch(`http://127.0.0.1:${server.address().port}${route}`)).status).toBe(200);
    }
    expect((await post('/api/favourites', {})).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${server.address().port}/api/career`)).status).toBe(404); // GET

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

  test('clients who leave free their places, and their readings never start', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const body = { name: 'T', ...BIRTH, transitDate: '2026-05-17' };
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    execFile.mockClear();
    const running = post('/api/career', body);
    await wait(50);
    const leaving = new AbortController();
    const gone = Array.from({ length: MAX_WAITING }, () =>
      post('/api/career', body, leaving.signal).catch(e => e.name));
    await wait(200);
    expect((await post('/api/career', body)).status).toBe(503);

    leaving.abort();
    expect(await Promise.all(gone)).toEqual(Array(MAX_WAITING).fill('AbortError'));
    await wait(100);
    const next = post('/api/career', body); // welcome again
    await wait(50);
    expect(execFile).toHaveBeenCalledTimes(1);
    finish.shift()();
    expect((await running).status).toBe(500); // the fake failure
    while (!finish.length) await wait(5);
    finish.shift()();
    expect((await next).status).toBe(500);
    expect(execFile).toHaveBeenCalledTimes(2);
    jest.restoreAllMocks();
  }, 20000);
});
