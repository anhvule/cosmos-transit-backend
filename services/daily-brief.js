// The score-free part of the owner's daily brief: active dasha, milestone
// events and market signal. It never computes Mind & Energy scores, so it
// cannot leak them; the route adds stored scores once the entry is saved.

const { computeFilteredEvents } = require('./event-filter');
const { computeDashaAtDate } = require('./dasha');
const { planetMap } = require('./investment-dasha');

const PHASE_RE = /:\s*(Starts|Exact|Ends)$/;

function shiftDate(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().substring(0, 10);
}

function activeDasha(profile, natalPlanets, date) {
  const moon = planetMap(natalPlanets).Moon;
  if (!moon || moon.fullDegree == null) throw new Error('Could not determine natal Moon longitude');
  // Same naive-instant convention as /api/dasha and services/mind-energy.js.
  const birthMoment = new Date(`${profile.birthDate}T${profile.birthTime}:00Z`);
  const dasha = computeDashaAtDate(birthMoment, moon.fullDegree, new Date(`${date}T12:00:00Z`));
  const period = p => p && {
    planet: p.planet,
    startDate: p.startDate.toISOString(),
    endDate: p.endDate.toISOString(),
  };
  return {
    mahadasha: period(dasha.mahadasha),
    antardasha: period(dasha.antardasha),
    pratyantardasha: period(dasha.pratyantardasha),
  };
}

function milestoneEvents(yesterday, today, tomorrow) {
  return computeFilteredEvents(yesterday, today, tomorrow)
    .filter(e => e.description && (e.type === 'transit_house' || PHASE_RE.test(e.description)))
    .map(e => ({ description: e.description, impact: e.impact }));
}

/**
 * @param {Object} profile owner profile
 * @param {string} date    "YYYY-MM-DD"
 * @param {Object} deps    { getReport, computeMarketSignal }
 */
async function buildBrief(profile, date, { getReport, computeMarketSignal }) {
  const [yesterday, today, tomorrow, market] = await Promise.all([
    getReport(profile, shiftDate(date, -1)),
    getReport(profile, date),
    getReport(profile, shiftDate(date, 1)),
    computeMarketSignal([date]),
  ]);
  const { verdict, confidence, summary } = market.days[0];
  return {
    date,
    dasha: activeDasha(profile, today.natalPlanets, date),
    milestones: milestoneEvents(yesterday, today, tomorrow),
    marketSignal: { verdict, confidence, summary },
  };
}

module.exports = { buildBrief };
