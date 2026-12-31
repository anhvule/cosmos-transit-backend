// The market signal's charts share one Python process, with the results of one each.
const path = require('path');
process.env.PYTHON_BIN = path.join(__dirname, '..', '.venv', 'bin', 'python');
process.env.ASTROLOGY_ENGINE = 'kerykeion';

jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  return { ...actual, execFile: jest.fn(actual.execFile) };
});

const { execFile } = require('child_process');
const bridge = require('../services/astrology_kerykeion_bridge');
const { INVESTOR_PROFILES, computeMarketSignal, weekDates } = require('../services/market-signal');
const { createTestApp, postJson } = require('./helpers/test_app');

const WEEK = weekDates('2026-05-11');
const inputFor = ({ birthDate, birthTime, latitude, longitude, timezone }, transitDates) =>
  ({ birthDate, birthTime, latitude, longitude, timezone, transitDates });

beforeEach(() => execFile.mockClear());
afterEach(() => jest.restoreAllMocks());

describe('one Python process per request', () => {
  const app = createTestApp();

  test('/api/market-signal', async () => {
    const { status, body } = await postJson(app, '/api/market-signal', { transitDate: '2026-05-17' });
    expect(status).toBe(200);
    expect(body.day.perInvestor.map(p => p.profileKey)).toEqual(INVESTOR_PROFILES.map(p => p.key));
    expect(execFile).toHaveBeenCalledTimes(1);
  }, 30000);

  test('/api/market-signal-weekly', async () => {
    const { status, body } = await postJson(app, '/api/market-signal-weekly', { weekStart: WEEK[0] });
    expect(status).toBe(200);
    expect(body.days.map(d => d.date)).toEqual(WEEK);
    expect(execFile).toHaveBeenCalledTimes(1);
  }, 30000);
});

describe('several charts at once (real engine)', () => {
  test('equals one batch call per chart, for a week', async () => {
    const inputs = INVESTOR_PROFILES.map(p => inputFor(p, WEEK));
    const together = await bridge.callPythonCharts(inputs);
    expect(execFile).toHaveBeenCalledTimes(1);
    const alone = await Promise.all(inputs.map(bridge.callPythonBatch));
    for (const chart of alone) {
      for (const date of WEEK) expect(chart.results[date].length).toBeGreaterThan(0);
    }
    // As text, so that key order and every digit count too.
    expect(JSON.stringify(together)).toBe(JSON.stringify(alone));
  }, 60000);

  test('gain and loss signs equal those of each chart on its own', async () => {
    const together = await bridge.getInvestmentSignsForCharts(INVESTOR_PROFILES, WEEK);
    const alone = await Promise.all(
      INVESTOR_PROFILES.map(p => bridge.getInvestmentSignsForCharts([p], WEEK)),
    );
    expect(together).toEqual(alone.flat());
    expect(together.flat().some(d => d.gainSigns.length && d.lossSigns.length)).toBe(true);
  }, 60000);

  test("each investor gets their own chart's signs", async () => {
    const { days } = await computeMarketSignal(WEEK);
    const alone = await Promise.all(
      INVESTOR_PROFILES.map(p => bridge.getInvestmentSignsForCharts([p], WEEK)),
    );
    days.forEach((day, d) => {
      expect(day.perInvestor.map(p => [p.profileKey, p.gainSigns, p.lossSigns])).toEqual(
        INVESTOR_PROFILES.map((p, i) => [p.key, alone[i][0][d].gainSigns, alone[i][0][d].lossSigns]),
      );
    });
  }, 60000);

  test('a failing date is empty and leaves the other dates alone', async () => {
    const dates = ['2026-02-28', '2026-02-30', '2026-03-01'];
    const inputs = INVESTOR_PROFILES.map(p => inputFor(p, dates));
    const together = await bridge.callPythonCharts(inputs);
    for (const chart of together) {
      expect(Object.keys(chart.results)).toEqual(['2026-02-28', '2026-03-01']);
      expect(chart.planetHouses['2026-02-30']).toEqual({});
    }
    const alone = await Promise.all(inputs.map(bridge.callPythonBatch));
    expect(JSON.stringify(together)).toBe(JSON.stringify(alone));

    const { days } = await computeMarketSignal(dates);
    expect(days[1].perInvestor.map(p => [p.verdict, p.gainSigns, p.lossSigns]))
      .toEqual(INVESTOR_PROFILES.map(() => ['normal', [], []]));
  }, 60000);

  test('one bad chart fails the call without birth data in the error or the log', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const bad = { ...INVESTOR_PROFILES[1], birthTime: '04:37x', timezone: 'Europe/Nowhere' };
    const err = await bridge.getInvestmentSignsForCharts([INVESTOR_PROFILES[0], bad], WEEK).catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('Kerykeion batch failed (exit 1)');
    expect(log.mock.calls).toEqual([['Kerykeion batch failed (exit 1)']]);
  }, 30000);
});

test('no dates: no days, and Python is not started', async () => {
  expect((await computeMarketSignal([])).days).toEqual([]);
  expect(await bridge.getInvestmentSignsForCharts(INVESTOR_PROFILES, [])).toEqual([[], [], []]);
  expect(execFile).not.toHaveBeenCalled();
});
