const express = require('express');
const router = express.Router();
const { makeDayHandler, makePeriodHandler } = require('./_helpers');
const { lensLookup, pandaLookup } = require('../services/interpretations');

router.post('/career', makeDayHandler(lensLookup('career')));
router.post('/relationship', makeDayHandler(lensLookup('relationship')));
router.post('/advice', makeDayHandler(lensLookup('advice')));
router.post('/food', makeDayHandler(lensLookup('food')));

// ── /api/panda/* routes ──────────────────────────────────────────────
// Same kerykeion call + same response shape as the lens routes above;
// interpretation resolves ascendant-specific text first, then the
// generic ('*') template set.
router.post('/panda/career',       makeDayHandler(pandaLookup('career')));
router.post('/panda/relationship', makeDayHandler(pandaLookup('relationship')));

router.post('/investment-weekly', makePeriodHandler('week', lensLookup('investment')));
router.post('/investment-monthly', makePeriodHandler('month', lensLookup('investment')));

module.exports = router;
