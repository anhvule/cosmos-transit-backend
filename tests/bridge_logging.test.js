// The kerykeion bridge must not log birth data, natal placements or event
// descriptions, on success or on failure, and its errors (which route
// handlers log) must not carry them either.
jest.mock('child_process', () => ({
  ...jest.requireActual('child_process'),
  execFile: jest.fn(),
}));

const { execFile } = require('child_process');
const bridge = require('../services/astrology_kerykeion_bridge');

const BIRTH = {
  birthDate: '1987-03-14', birthTime: '04:37', latitude: 48.8566, longitude: 2.3522,
  timezone: 'Europe/Paris',
};
// Strings that must never reach a log line or an error message.
const SECRETS = ['1987-03-14', '1987', '04:37', '48.8566', '2.3522', 'Europe/Paris',
  'Scorpio', 'Natal Venus', 'h7'];

const RESULT = {
  natalPlanets: [
    { name: 'Ascendant', sign: 'Scorpio', house: 1, fullDegree: 215 },
    { name: 'Venus', sign: 'Scorpio', house: 7, fullDegree: 220 },
  ],
  natalPlanetsTropical: [],
  transitPlanets: [{ name: 'Mars', sign: 'Scorpio', house: 1 }],
  transitEvents: [{ type: 'aspect', description: 'Transit Mars Conjunct Natal Venus : Exact' }],
};

// execFile fake: replies with (error, stdout, stderr) once stdin is closed.
function engineReplies(error, stdout, stderr) {
  execFile.mockImplementation((bin, args, opts, cb) => ({
    stdin: { on: () => {}, write: () => {}, end: () => setImmediate(() => cb(error, stdout, stderr)) },
  }));
}

function execError(stderr) {
  // Shaped like Node's execFile error: the message repeats stderr.
  const e = new Error(`Command failed: python astrology_kerykeion.py --json\n${stderr}`);
  e.code = 1;
  e.killed = false;
  e.signal = null;
  return e;
}

let logged;
beforeEach(() => {
  execFile.mockReset();
  logged = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    jest.spyOn(console, level).mockImplementation((...args) => {
      logged.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
});
afterEach(() => jest.restoreAllMocks());

function expectNoSecrets(text) {
  for (const s of SECRETS) expect(text).not.toContain(s);
}

describe('success', () => {
  test.each(['getNatalTransits', 'getNatalTransitsAndReport'])('%s logs nothing personal', async fn => {
    engineReplies(null, JSON.stringify(RESULT), '');
    await bridge[fn](BIRTH, '2026-05-17');
    expectNoSecrets(logged.join('\n'));
  });

  test('callPythonBatch logs nothing personal', async () => {
    engineReplies(null, JSON.stringify({ results: {}, natalPlanets: RESULT.natalPlanets }), '');
    await bridge.callPythonBatch({ ...BIRTH, transitDates: ['2026-05-17'] });
    expectNoSecrets(logged.join('\n'));
  });
});

describe('failure', () => {
  const stderr = JSON.stringify({ error: `bad input ${JSON.stringify(BIRTH)} Natal Venus h7 Scorpio` });

  test.each(['getNatalTransits', 'getNatalTransitsAndReport'])(
    '%s: engine exits non-zero', async fn => {
      engineReplies(execError(stderr), '', stderr);
      const err = await bridge[fn](BIRTH, '2026-05-17').catch(e => e);
      expect(err).toBeInstanceOf(Error);
      expectNoSecrets(err.message);
      expectNoSecrets(logged.join('\n'));
      expect(logged.join('\n')).toMatch(/Kerykeion calculation failed \(exit 1\)/);
    },
  );

  test('callPythonBatch: engine exits non-zero', async () => {
    engineReplies(execError(stderr), '', stderr);
    const err = await bridge.callPythonBatch({ ...BIRTH, transitDates: ['2026-05-17'] }).catch(e => e);
    expectNoSecrets(err.message);
    expectNoSecrets(logged.join('\n'));
  });

  test('timeout is described without birth data', async () => {
    const e = execError(stderr);
    e.killed = true;
    e.signal = 'SIGTERM';
    e.code = null;
    engineReplies(e, '', stderr);
    const err = await bridge.getNatalTransits(BIRTH, null).catch(x => x);
    expect(err.message).toBe('Kerykeion calculation failed (killed by SIGTERM)');
  });

  test.each(['getNatalTransits', 'callPythonBatch'])('%s: unparseable stdout', async fn => {
    engineReplies(null, `not json ${JSON.stringify(BIRTH)}`, '');
    const err = await bridge[fn]({ ...BIRTH, transitDates: [] }, null).catch(e => e);
    expectNoSecrets(err.message);
    expectNoSecrets(logged.join('\n'));
  });

  test.each(['getNatalTransits', 'callPythonBatch'])('%s: error reported in stdout JSON', async fn => {
    engineReplies(null, stderr, '');
    const err = await bridge[fn]({ ...BIRTH, transitDates: [] }, null).catch(e => e);
    expectNoSecrets(err.message);
    expectNoSecrets(logged.join('\n'));
  });
});

describe('varshaphal engine errors', () => {
  const { getYearlySummary } = require('../services/varshaphal');
  const personal = `bad input ${JSON.stringify(BIRTH)}`;

  test.each([
    ['non-zero exit', execError(personal), ''],
    ['unparseable stdout', null, personal],
    ['error reported in stdout JSON', null, JSON.stringify({ error: personal })],
  ])('%s carries nothing personal', async (_label, error, stdout) => {
    engineReplies(error, stdout, personal);
    const err = await getYearlySummary(BIRTH, 2026).catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/varshaphal/i);
    expectNoSecrets(err.message);
    expectNoSecrets(logged.join('\n'));
  });
});

test.each([
  ['kerykeion', () => bridge.getNatalTransits(BIRTH, null)],
  ['varshaphal', () => require('../services/varshaphal').getYearlySummary(BIRTH, 2026)],
])('%s: Python closing its input early is a failed reading, not a crash', async (_label, call) => {
  execFile.mockImplementation((bin, args, opts, cb) => {
    const stdin = new (require('events').EventEmitter)();
    stdin.write = () => {};
    stdin.end = () => {
      stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })); // throws if unheard
      setImmediate(() => cb(execError(''), '', ''));
    };
    return { stdin };
  });
  await expect(call()).rejects.toThrow(/exit 1/);
});
