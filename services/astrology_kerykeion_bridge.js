/**
 * Node.js bridge to the kerykeion-powered Python transit engine.
 *
 * Spawns services/astrology_kerykeion.py as a child process (JSON over
 * stdin/stdout), which uses kerykeion (Swiss Ephemeris) for local calculations.
 */

const { execFile } = require('child_process');
const path = require('path');

const PYTHON_SCRIPT = path.join(__dirname, 'astrology_kerykeion.py');
const PYTHON_BIN = process.env.PYTHON_BIN || 'python3';

// A non-personal description of an execFile failure, for logs and errors.
function failureReason(error) {
  if (error.killed) return `killed by ${error.signal || 'signal'}`;
  if (typeof error.code === 'number') return `exit ${error.code}`;
  return error.code || 'spawn error';
}

/**
 * Call the Python kerykeion script with JSON input/output.
 *
 * @param {Object} input - JSON payload to send to Python stdin
 * @returns {Promise<Object>} Parsed JSON response from Python stdout
 */
function callPython(input) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      PYTHON_BIN,
      [PYTHON_SCRIPT, '--json'],
      { timeout: 30000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          // stderr and error.message can echo the request (birth data): keep them out.
          const msg = `Kerykeion calculation failed (${failureReason(error)})`;
          console.error(msg);
          return reject(new Error(msg));
        }
        try {
          const result = JSON.parse(stdout.trim());
          if (result.error) {
            return reject(new Error('Kerykeion reported an error'));
          }
          resolve(result);
        } catch (parseErr) {
          console.error('Failed to parse kerykeion response');
          reject(new Error('Failed to parse kerykeion response'));
        }
      },
    );

    // Send JSON input to Python's stdin
    child.stdin.write(JSON.stringify(input));
    child.stdin.end();
  });
}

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
  const input = {
    birthDate: birthData.birthDate,
    birthTime: birthData.birthTime,
    latitude: birthData.latitude,
    longitude: birthData.longitude,
    timezone: birthData.timezone || 'Asia/Ho_Chi_Minh',
    transitDate: transitDate || null,
  };

  const result = await callPython(input);

  return {
    natalPlanets: result.natalPlanets,
    natalPlanetsTropical: result.natalPlanetsTropical,
    transitPlanets: result.transitPlanets,
  };
}

/**
 * Combined fetch + calculate in a single Python call (more efficient).
 *
 * This is the recommended method — it does everything in one Python process
 * invocation instead of two.
 *
 * @param {Object} birthData - { birthDate, birthTime, latitude, longitude, timezone }
 * @param {string} [transitDate] - "YYYY-MM-DD" or null for today
 * @returns {Promise<{natalPlanets, natalPlanetsTropical, transitPlanets, transitEvents}>}
 */
async function getNatalTransitsAndReport(birthData, transitDate) {
  const input = {
    birthDate: birthData.birthDate,
    birthTime: birthData.birthTime,
    latitude: birthData.latitude,
    longitude: birthData.longitude,
    timezone: birthData.timezone || 'Asia/Ho_Chi_Minh',
    transitDate: transitDate || null,
  };

  const result = await callPython(input);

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
function callPythonBatch(input) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      PYTHON_BIN,
      [PYTHON_SCRIPT, '--json-batch'],
      { timeout: 120000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          // stderr and error.message can echo the request (birth data): keep them out.
          const msg = `Kerykeion batch failed (${failureReason(error)})`;
          console.error(msg);
          return reject(new Error(msg));
        }
        try {
          const result = JSON.parse(stdout.trim());
          if (result.error) return reject(new Error('Kerykeion reported an error'));
          resolve(result);
        } catch (parseErr) {
          console.error('Failed to parse kerykeion batch response');
          reject(new Error('Failed to parse kerykeion batch response'));
        }
      },
    );
    child.stdin.write(JSON.stringify(input));
    child.stdin.end();
  });
}

/**
 * Evaluate the shared gain-vs-loss rule sets for an arbitrary date list.
 * Single Python batch invocation per call — used by the multi-investor
 * market-signal aggregator where each profile is evaluated against the
 * same caller-supplied date range (typically a 7-day week).
 *
 * Returns per-date results for EVERY requested date (including empty
 * { gainSigns: [], lossSigns: [] } days), unlike the month-scoped
 * functions which skip zero-sign days.
 *
 * Filtering rule (matches the existing month functions):
 *   - LOSS_RULES are evaluated against :Exact + unqualified events only
 *     (drop :Starts / :Ends — approaching/separating windows are too
 *     weak to count as risk triggers).
 *   - GAIN_RULES are evaluated against the full event stream (the existing
 *     gain function applies no filtering — benefic energy is considered
 *     present through the separating phase).
 */
async function getInvestmentSignsForDates(birthData, dates) {
  const { LOSS_RULES, GAIN_RULES, evaluateRules } = require('./investment-signs-rules');

  if (!Array.isArray(dates) || dates.length === 0) return [];
  const uniqueDates = Array.from(new Set(dates)).sort();

  const input = {
    birthDate: birthData.birthDate,
    birthTime: birthData.birthTime,
    latitude: birthData.latitude,
    longitude: birthData.longitude,
    timezone: birthData.timezone || 'Asia/Ho_Chi_Minh',
    transitDates: uniqueDates,
  };
  const { results, planetHouses } = await callPythonBatch(input);

  return uniqueDates.map(date => {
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
  });
}
module.exports = {
  getNatalTransits,
  getNatalTransitsAndReport,
  getInvestmentSignsForDates,
  callPythonBatch,
  failureReason,
};
