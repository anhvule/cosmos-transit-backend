/**
 * Event-matching verification (restored from root verify_planner* scripts).
 *
 * Asserts computeFilteredEvents keeps known aspect windows as continuous
 * day ranges with the planner's edges: first :Starts day, :Exact run, last
 * :Ends day. Calls the real Python kerykeion process once per date; all
 * suites share the results.
 *
 * These suites used to cover getMatchingDatesForMonth (removed), which
 * reduced each phase to one milestone day. "Milestone" below is the day that
 * function returned.
 */

const { getNatalTransitsAndReport } = require('../services/astrology_kerykeion_bridge');
const { computeFilteredEvents } = require('../services/event-filter');

// Birth data shared across all suites
const JACK = {
  birthDate: '1991-12-29',
  birthTime: '13:30',
  latitude: 10.7765713,
  longitude: 106.7012093,
  timezone: 'Asia/Ho_Chi_Minh',
};

const FETCH_TIMEOUT = 180_000; // 3 minutes
const FETCH_CONCURRENCY = 4;

// Inclusive list of YYYY-MM-DD dates.
function dateRange(start, end) {
  const out = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

// July–September 2026, plus a day each side for yesterday/tomorrow context.
const DATES = dateRange('2026-06-30', '2026-10-01');
const resultsByDate = new Map();

beforeAll(async () => {
  const queue = [...DATES];
  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, async () => {
    while (queue.length) {
      const date = queue.shift();
      resultsByDate.set(date, await getNatalTransitsAndReport(JACK, date));
    }
  }));
}, FETCH_TIMEOUT);

/** The days in `month` on which each phase of `event` survives filtering. */
function phaseDays(event, month) {
  const days = { Starts: [], Exact: [], Ends: [] };
  for (let i = 1; i < DATES.length - 1; i++) {
    if (!DATES[i].startsWith(month)) continue;
    // Cloned because computeFilteredEvents mutates its input.
    const [yesterday, today, tomorrow] = [DATES[i - 1], DATES[i], DATES[i + 1]]
      .map(d => structuredClone(resultsByDate.get(d)));
    const kept = computeFilteredEvents(yesterday, today, tomorrow).map(e => e.description);
    for (const phase of Object.keys(days)) {
      if (kept.includes(`${event} : ${phase}`)) days[phase].push(DATES[i]);
    }
  }
  return days;
}

// ─── Mars aspect Sun in 9th house — August 2026 ──────────────────────────────

describe('Mars aspect Sun in 9th house — August 2026', () => {
  let days;

  beforeAll(() => {
    days = phaseDays('Mars aspect Sun in 9th house', '2026-08');
  });

  it('is one continuous range from the :Starts to the :Ends milestone', () => {
    expect([...days.Starts, ...days.Exact, ...days.Ends])
      .toEqual(dateRange('2026-08-20', '2026-08-26'));
  });

  it(':Starts first fires on 2026-08-20 (the milestone)', () => {
    expect(days.Starts).toEqual(dateRange('2026-08-20', '2026-08-21'));
  });

  it(':Exact runs 08-22 to 08-24, around the 2026-08-23 milestone', () => {
    // The old function kept only 08-23, the tightest-orb day.
    expect(days.Exact).toEqual(dateRange('2026-08-22', '2026-08-24'));
    expect(days.Exact).toContain('2026-08-23');
  });

  it(':Ends last fires on 2026-08-26 (the milestone)', () => {
    expect(days.Ends).toEqual(dateRange('2026-08-25', '2026-08-26'));
  });
});

// ─── Jupiter aspect Mercury in 8th house — September 2026 ────────────────────

describe('Jupiter aspect Mercury in 8th house — September 2026', () => {
  let days;

  beforeAll(() => {
    days = phaseDays('Jupiter aspect Mercury in 8th house', '2026-09');
  });

  it('is one continuous range from the start of the month to the last :Ends day', () => {
    expect([...days.Starts, ...days.Exact, ...days.Ends])
      .toEqual(dateRange('2026-09-01', '2026-09-24'));
  });

  it(':Starts carries over from August until :Exact begins', () => {
    // The old function returned no :Starts in September, because the run had
    // already begun in August. computeFilteredEvents keeps every in-orb day,
    // so the rest of that run (08-26 onwards) is still listed.
    expect(days.Starts).toEqual(dateRange('2026-09-01', '2026-09-04'));
  });

  it(':Exact runs 09-05 to 09-14, around the 2026-09-12 milestone', () => {
    // The old function kept only 09-12, the last day under its 0.6°
    // slow-planet cap. The planner doc's Exact day, 09-09, is also in the run.
    expect(days.Exact).toEqual(dateRange('2026-09-05', '2026-09-14'));
    expect(days.Exact).toContain('2026-09-12');
    expect(days.Exact).toContain('2026-09-09');
  });

  it(':Ends last fires on 2026-09-24', () => {
    // The old function gave 09-27: it capped slow-planet :Ends at 4°, while
    // computeFilteredEvents caps it at 3.0° (09-24 is 2.94°, 09-25 is 3.12°).
    // 09-24 is the planner doc's own Ends day.
    expect(days.Ends).toEqual(dateRange('2026-09-15', '2026-09-24'));
  });
});

// ─── Jupiter aspect Mercury in 8th house — August 2026 ───────────────────────

describe('Jupiter aspect Mercury in 8th house — August 2026', () => {
  let days;

  beforeAll(() => {
    days = phaseDays('Jupiter aspect Mercury in 8th house', '2026-08');
  });

  it(':Starts first fires on 2026-08-26 (the milestone) and runs to month end', () => {
    expect(days.Starts).toEqual(dateRange('2026-08-26', '2026-08-31'));
  });

  it('does not fire :Exact or :Ends in August', () => {
    expect(days.Exact).toEqual([]);
    expect(days.Ends).toEqual([]);
  });
});

// ─── Jupiter aspect Saturn in 10th house — July 2026 ─────────────────────────

describe('Jupiter aspect Saturn in 10th house — July 2026', () => {
  let days;

  beforeAll(() => {
    days = phaseDays('Jupiter aspect Saturn in 10th house', '2026-07');
  });

  it('is one continuous range from the :Starts milestone to month end', () => {
    expect([...days.Starts, ...days.Exact])
      .toEqual(dateRange('2026-07-14', '2026-07-31'));
  });

  it(':Starts first fires on 2026-07-14 (the milestone)', () => {
    expect(days.Starts).toEqual(dateRange('2026-07-14', '2026-07-23'));
  });

  it(':Exact runs from 07-24 past month end, around the 2026-07-30 milestone', () => {
    // The old function kept only 07-30, the last day under its 0.6°
    // slow-planet cap. The planner doc's Exact day, 07-28, is also in the run.
    expect(days.Exact).toEqual(dateRange('2026-07-24', '2026-07-31'));
    expect(days.Exact).toContain('2026-07-30');
    expect(days.Exact).toContain('2026-07-28');
  });

  it('does not fire :Ends in July (aspect continues into August)', () => {
    expect(days.Ends).toEqual([]);
  });
});
