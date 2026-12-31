/**
 * Node.js bridge to the kerykeion-powered Python transit engine.
 *
 * Spawns services/astrology_kerykeion.py as a child process (JSON over
 * stdin/stdout), which uses kerykeion (Swiss Ephemeris) for local calculations.
 */

const { execFile } = require('child_process');
const path = require('path');
const { runEngine } = require('./engine-queue');

const PYTHON_SCRIPT = path.join(__dirname, 'astrology_kerykeion.py');
const PYTHON_BIN = process.env.PYTHON_BIN || 'python3';

// A non-personal description of an execFile failure, for logs and errors.
function failureReason(error) {
  if (error.killed) return `killed by ${error.signal || 'signal'}`;
  if (typeof error.code === 'number') return `exit ${error.code}`;
  return error.code || 'spawn error';
}

/**
 * Run the Python script in one mode: JSON on stdin, JSON on stdout. Waits for a
 * free engine slot first.
 */
function runScript(flag, input, { label, timeout, maxBuffer }) {
  return runEngine(() => new Promise((resolve, reject) => {
    const child = execFile(
      PYTHON_BIN,
      [PYTHON_SCRIPT, flag],
      { timeout, maxBuffer },
      (error, stdout) => {
        if (error) {
          // stderr and error.message can echo the request (birth data): keep them out.
          const msg = `Kerykeion ${label} failed (${failureReason(error)})`;
          console.error(msg);
          return reject(new Error(msg));
        }
        try {
          const result = JSON.parse(stdout.trim());
          if (result.error) return reject(new Error('Kerykeion reported an error'));
          resolve(result);
        } catch (parseErr) {
          const msg = `Failed to parse kerykeion ${label} response`;
          console.error(msg);
          reject(new Error(msg));
        }
      },
    );
    // Python can exit before reading its input; without a listener that error
    // would crash the server. The callback above reports the failure.
    child.stdin.on('error', () => {});
    child.stdin.write(JSON.stringify(input));
    child.stdin.end();
  }));
}

const MB = 1024 * 1024;

/** One date. @returns {Promise<Object>} Parsed JSON response */
const callPython = input =>
  runScript('--json', input, { label: 'calculation', timeout: 30000, maxBuffer: MB });

/**
 * Fetch natal (sidereal + tropical) and transit (tropical) planet data.
 *
 * Accepts birthData and optional transitDate, returns
 * { natalPlanets, natalPlanetsTropical, transitPlanets }.
 *
 * @param {Object} birthData - { birthDate, birthTime, latitude, longitude, timezone }
 * @param {string} [transitDate] - "YYYY-MM-DD" or null for today
 * @returns {Promise<{natalPlanets, natalPlanetsTropical, transitPlanets}>}
 */
async function getNatalTransits(birthData, transitDate) {
  const input = engineInput(birthData, { transitDate: transitDate || null });

  const result = await callPython(input);

  return {
    natalPlanets: result.natalPlanets,
    natalPlanetsTropical: result.natalPlanetsTropical,
    transitPlanets: result.transitPlanets,
  };
}

const engineInput = (birthData, dates) => ({
  birthDate: birthData.birthDate,
  birthTime: birthData.birthTime,
  latitude: birthData.latitude,
  longitude: birthData.longitude,
  timezone: birthData.timezone || 'Asia/Ho_Chi_Minh',
  ...dates,
});

/**
 * Combined fetch + calculate for one date in a single Python call.
 * For several dates use getReportsForDates, which costs about the same as one.
 *
 * @param {Object} birthData - { birthDate, birthTime, latitude, longitude, timezone }
 * @param {string} [transitDate] - "YYYY-MM-DD" or null for today
 * @returns {Promise<{natalPlanets, natalPlanetsTropical, transitPlanets, transitEvents}>}
 */
async function getNatalTransitsAndReport(birthData, transitDate) {
  return nestRulers(await callPython(engineInput(birthData, { transitDate: transitDate || null })));
}

/**
 * getNatalTransitsAndReport for each of `dates`, in one Python process.
 * Fails as a whole if any date fails.
 *
 * @param {Object} birthData
 * @param {string[]} dates - "YYYY-MM-DD"
 * @returns {Promise<Map<string, Object>>} date -> same shape as getNatalTransitsAndReport
 */
async function getReportsForDates(birthData, dates) {
  const { days, ...natal } = await runScript(
    '--json-days',
    engineInput(birthData, { transitDates: dates }),
    { label: 'calculation', timeout: 120000, maxBuffer: 16 * MB },
  );
  return new Map(dates.map(date => [date, nestRulers({ ...natal, ...days[date] })]));
}

/** Nest ruler events under their primary event and keep only real house ingresses. */
function nestRulers(result) {
  // ── Group events: each primary event absorbs trailing ruler/dispositor events
  // ── Then filter transit_house groups by ingress, and nest rulers on each event
  const RULER_TYPES = new Set(['ruler', 'dispositor']);

  const planetDataMap = Object.fromEntries(
    (result.transitPlanets || []).map(p => [p.name, p]),
  );

  const isIngress = planet => {
    const pd = planetDataMap[planet];
    if (!pd || pd.sidereal_abs_pos == null || pd.speed == null) return true;
    const todayEod     = (pd.sidereal_abs_pos + pd.speed * 0.5 + 360) % 360;
    const yesterdayEod = (pd.sidereal_abs_pos - pd.speed * 0.5 + 360) % 360;
    return Math.floor(todayEod / 30) !== Math.floor(yesterdayEod / 30);
  };

  // Step 1 — group consecutive ruler/dispositor events under their primary event
  const groups = [];
  let cur = null;
  for (const e of result.transitEvents) {
    if (!RULER_TYPES.has(e.type)) {
      cur = { primary: e, rulers: [] };
      groups.push(cur);
    } else if (cur) {
      cur.rulers.push(e);
    }
  }

  // Step 2 — filter transit_house groups by ingress (orphaned rulers are auto-dropped)
  const filteredGroups = groups.filter(g =>
    g.primary.type !== 'transit_house' || isIngress(g.primary.planet),
  );

  // Step 3 — flatten with rulers nested on each primary event
  result.transitEvents = filteredGroups.map(g => ({ ...g.primary, rulers: g.rulers }));

  return result;
}

/**
 * Call the Python kerykeion script in batch mode (multiple transit dates,
 * single Python process invocation).
 *
 * @param {Object} input - JSON payload including transitDates array
 * @returns {Promise<Object>} { results: { "YYYY-MM-DD": [...events] } }
 */
const callPythonBatch = input =>
  runScript('--json-batch', input, { label: 'batch', timeout: 120000, maxBuffer: 4 * MB });

/**
 * callPythonBatch for several charts, in one Python process.
 * Fails as a whole if any chart fails.
 *
 * @param {Object[]} inputs - one callPythonBatch input per chart
 * @returns {Promise<Object[]>} one callPythonBatch result per chart, in order
 */
const callPythonCharts = async inputs => (await runScript(
  '--json-charts', { charts: inputs }, { label: 'batch', timeout: 120000, maxBuffer: 16 * MB },
)).charts;

/**
 * Evaluate the shared gain-vs-loss rule sets for several charts over an
 * arbitrary date list. Single Python invocation per call — used by the
 * multi-investor market-signal aggregator where each profile is evaluated
 * against the same caller-supplied date range (typically a 7-day week).
 *
 * Returns one array per chart, in order, with results for EVERY requested
 * date (including empty { gainSigns: [], lossSigns: [] } days), unlike the
 * month-scoped functions which skip zero-sign days.
 *
 * Filtering rule (matches the existing month functions):
 *   - LOSS_RULES are evaluated against :Exact + unqualified events only
 *     (drop :Starts / :Ends — approaching/separating windows are too
 *     weak to count as risk triggers).
 *   - GAIN_RULES are evaluated against the full event stream (the existing
 *     gain function applies no filtering — benefic energy is considered
 *     present through the separating phase).
 */
async function getInvestmentSignsForCharts(charts, dates) {
  const { LOSS_RULES, GAIN_RULES, evaluateRules } = require('./investment-signs-rules');

  if (!Array.isArray(dates) || dates.length === 0) return charts.map(() => []);
  const uniqueDates = Array.from(new Set(dates)).sort();

  const reports = await callPythonCharts(
    charts.map(birthData => engineInput(birthData, { transitDates: uniqueDates })),
  );

  return reports.map(({ results, planetHouses }) => uniqueDates.map(date => {
    const allEvents = results[date] || [];
    const houses = planetHouses[date] || {};

    const lossEvents = allEvents.filter(
      e => !/(:\s*(Starts|Ends))$/.test(e.description || ''),
    );

    const { signs: lossSigns, topWeight: lossTopWeight } =
      evaluateRules(LOSS_RULES, lossEvents, houses);
    const { signs: gainSigns, topWeight: gainTopWeight } =
      evaluateRules(GAIN_RULES, allEvents, houses);

    const lossScore = lossSigns.reduce((s, x) => s + (x.weight || 0), 0);
    const gainScore = gainSigns.reduce((s, x) => s + (x.weight || 0), 0);

    return {
      date,
      gainSigns,
      lossSigns,
      gainScore,
      lossScore,
      gainTopWeight,
      lossTopWeight,
      netScore: gainScore - lossScore,
    };
  }));
}
module.exports = {
  getNatalTransits,
  getNatalTransitsAndReport,
  getReportsForDates,
  getInvestmentSignsForCharts,
  callPythonBatch,
  callPythonCharts,
  failureReason,
};
