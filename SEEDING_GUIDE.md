# Per-Ascendant Description Seeding Guide

> Runtime reads the unified `interpretations` table in `db/cosmos.db`, built
> from the JSON seeds under `db/seeds/` by `npm run seed`. The older per-lens
> SQLite flow and its scripts are gone; see "Legacy files still on disk" at
> the end for what is left of it.

This guide tells another agent (or you, in a future session) how to fill in
the per-ascendant event descriptions for a new native — given their birth
data, you produce ~530 chart-specific descriptions across one or more
event-database categories (career / relationship / investment / advice / food
/ gain / loss / engineering / network / galactic).

Each description is a focused Vedic interpretation, written from a specific
**lens** (career, food, advice, etc.), tuned to the native's actual natal
chart so the output is meaningful for that person rather than generic.

---

## 1. Inputs you need

A native's birth data:

```json
{
  "name": "...",
  "birthDate": "YYYY-MM-DD",
  "birthTime": "HH:mm",
  "latitude":  16.0427,
  "longitude": 120.7946,
  "timezone":  8
}
```

Plus the **lens** to write from (one or more). The seeded `description` text
is what the endpoint (`routes/readings.js`) returns as `interpretation` for
matching events.

| Lens | API endpoint | Seed file | What it covers |
|---|---|---|---|
| career | `POST /api/career` | `career.json` | promotion, layoff, projects, contracts, boss, colleagues |
| relationship | `POST /api/relationship` | `relationship.json` | partner, marriage, romance, social bonds |
| investment | `POST /api/investment-weekly`, `-monthly` | `investment.json` | speculation, finance, equity, gains |
| advice | `POST /api/advice` | `advice.json` | daily-navigation, what to do/avoid today |
| food | `POST /api/food` | `food.json` | diet, eating, digestion, Ayurvedic guidance |
| gain | none | `gain.json` | sudden gain / windfall windows |
| loss | none | `loss.json` | sudden loss / risk windows / what to protect |

Seed files live in `db/seeds/<ascendant>/` (lowercase), and the generic
fallback set in `db/seeds/_global/`.

---

## 2. Compute the natal chart

Run the kerykeion bridge to get sidereal Lahiri positions:

```bash
echo '{"birthDate":"1991-09-13","birthTime":"15:30","latitude":16.0427,
       "longitude":120.7946,"timezone":"Etc/GMT-8","transitDate":"2026-04-29"}' \
  | python3 services/astrology_kerykeion.py --json \
  | python3 -c "import sys, json; d=json.loads(sys.stdin.read()); \
                [print(p['name'], 'sign='+p.get('sign','?'), 'house='+str(p.get('house','?'))) \
                 for p in d.get('natalPlanets',[])]"
```

Note timezone: an integer like `8` becomes `Etc/GMT-8` (signs are inverted by
the POSIX convention; UTC+8 → `Etc/GMT-8`).

You'll get something like:

```
Ascendant     sign=Capricorn       house=1
Sun           sign=Leo             house=8
Moon          sign=Libra           house=10
Mercury       sign=Leo             house=8
Venus         sign=Cancer          house=7
Mars          sign=Virgo           house=9
Jupiter       sign=Leo             house=8
Saturn        sign=Capricorn       house=1
Rahu          sign=Sagittarius     house=12
Ketu          sign=Gemini          house=6
```

Capture: `ascendant_sign`, plus each of the 9 planets' (sign, house).

---

## 3. Create the seed file

Create `db/seeds/<ascendant>/<lens>.json`: an array of entries in the same
shape as the existing files. Each entry carries only the key fields its kind
uses:

```json
{
  "kind": "aspect",
  "transit_planet": "Mars",
  "natal_planet": "Venus",
  "phase": "exact",
  "display_name": "Mars aspect Venus in 9th house : Exact",
  "description": "..."
}
```

`services/cosmos_event_parser.js` documents the event names and the key each
one maps to.

A full set is about 530 events organized into 6 buckets (counts may
vary slightly; the rulers/dispositors counts depend on the natal chart):

| Bucket | Count | What it covers |
|---|---:|---|
| **Rulers** | 12 | The lord of each house (per ascendant) placed at its natal house |
| **Dispositors** | ~6 | Sign-lord of each natal planet's sign, placed at lord's house, deduped |
| **Transits** | 108 | Each of 9 planets through each of 12 houses |
| **Angle aspects** | 72 | 9 planets × {ASC, MC} × 4 phase variants |
| **Outer specials** | 8 | Pluto-Saturn and Uranus-Venus, × 4 phase variants |
| **Aspects** | 324 | 9 transit × 9 natal planets × 4 phases (natal house fixed) |

All other events **cannot fire** for this chart given the natal placements —
leave them out.

---

## 4. Authoring conventions

**Tone**

- Direct, actionable, second person.
- Never use astrology-jargon preambles (do not write "Mars-MC aspect
  exact —" or similar). The user reads pure guidance.
- ~80–200 words per description; tighter for aspects (high volume),
  fuller for rulers/dispositors (high leverage).
- Reference the natal placement explicitly when relevant — e.g. for a
  Capricorn-asc Saturn-in-1st native, food advice can mention Vata-dominant
  body, slow digestion, traditional warm cooked food. The interpretation
  must be recognizably *theirs*, not a horoscope-app generic.

**Character-count targets per lens**

The original Capricorn-native authored set defines the canonical length for
each lens. Match these distributions
when authoring a new ascendant — staying in range keeps the API responses
visually consistent across endpoints.

| Lens | Median chars | p25–p75 range | Hard ceiling |
|---|---:|---:|---:|
| advice | 213 | 184–226 | 260 |
| career | 234 | 224–246 | 360 |
| investment | 237 | 220–251 | 310 |
| food | 258 | 173–273 | 320 |
| gain | 234 | 171–298 | 450 |
| loss | 235 | 215–247 | 330 |
| relationship | 330 | 218–350 | 540 |

**Rule of thumb**: target the median ±20 chars for routine aspects; allow up
to the p75 for rulers and dispositors; only go beyond p75 when the natal
placement genuinely warrants the extra context.

**Lens-specific framing**

| Lens | Framing |
|---|---|
| career | boss, promotion, layoff, project, contract, colleague, status |
| relationship | partner, romance, social bond, public-face dynamics |
| investment | risk, speculation, equity events, gains, advisory |
| advice | what to do today, what to avoid today, navigation |
| food | what to eat, what to avoid, digestion, Ayurvedic dosha |
| gain | sudden gains, windfalls, opportunity windows |
| loss | sudden losses, risk windows, what to protect |

**Phase variants**

Each aspect has 4 phase strings:
- *(no phase)* — the broad window; describe overall meaning
- `: Starts` — rising / approaching; what to prepare
- `: Exact` — peak day; what to do *today*
- `: Ends` — separating / fading; what to lock in

---

## 4b. Unseeded lenses

A lens with no seed file for the native's ascendant still returns text. Lens
routes fall back to the Aries set and then to `_global`; panda routes fall
back straight to `_global`. There is no need to copy another ascendant's text.

---

## 5. Filling the seed file

Edit the JSON, then rebuild the table:

```bash
$EDITOR db/seeds/capricorn/career.json
npm run seed                                            # everything
npm run seed -- --ascendant=Capricorn --lens=career     # just this file
```

Partial fills are safe: leave out events you have not written yet and they
use the fallback above. Re-running overwrites each matching row with the
latest text.

---

## 6. Worked example: this user's chart

**Native**: Capricorn ascendant, born 1991-09-13 15:30, Pangasinan PH (UTC+8).

**Natal placements (sidereal Lahiri)**:
- Sun, Mercury, Jupiter — all in Leo, **8th** house (Vipareet Raja Yoga
  cluster; transformation through chaos is the central life theme)
- Moon — Libra, **10th** (career-emotion fusion, female-mentor channel)
- Venus — Cancer, **7th** (warm-partnership engine; deals close on
  emotional trust)
- Mars — Virgo, **9th** (exalted; brutal-precise dharma execution)
- Saturn — Capricorn, **1st** (own sign in lagna; self-discipline is
  identity)
- Rahu, Ketu — Sagittarius/Gemini axis, **12th/6th** (foreign-
  liberation vs. service-detachment)

**Lens applied** (career example):
- The 8th-house cluster makes career a series of regenerations —
  layoffs are gateways, not punishments
- Saturn-in-Lagna means slow, structural, permanent gains — never
  a meteoric rise
- Female mentors / clients (Moon-10th, Venus-7th) are the principal
  channel of advancement
- Ashtam Shani (8th-from-self Saturn) when transit Saturn enters
  Leo will be one of the most demanding career chapters of the
  decade

This native's career interpretations *must* reflect those structural
truths to be useful. A generic Capricorn-ascendant template would lose
specificity.

---

## 7. Coverage check

After seeding, verify:

```bash
sqlite3 db/cosmos.db "SELECT COUNT(*) FROM interpretations WHERE ascendant='<Ascendant>' AND lens='<lens>';"
node scripts/verify-migration.js   # every seed entry is in the table, unchanged
```

The count should equal the number of firable events filled (target ~530 for
full coverage of one lens).

---

## 8. After fill — runtime check

Hit the live API and confirm interpretations land:

```bash
curl -s -X POST http://localhost:3000/api/career \
  -H 'Content-Type: application/json' \
  -d '{"name":"...","birthDate":"...","birthTime":"...","latitude":"...",
       "longitude":"...","timezone":8,"transitDate":"<today>"}' | jq .
```

Every `aspects[].interpretation` and `rulers[].interpretation` should be
non-empty for a chart whose ascendant is fully seeded.

---

## 9. Existing seeded charts

Counts shown are the number of *firable* (chart-specific) events filled
per lens when they were authored.

| Chart | Ascendant | Career | Relationship | Advice | Food | Investment | Gain | Loss |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| 1991-09-13 15:30 PH (UTC+8) | Capricorn | ✅ 530 | ✅ ~720 (extended) | ✅ 530 | ✅ 530 | — | — | — |
| Synthetic representative chart | Cancer | ✅ 529 | ✅ 529 | ✅ 529 | ✅ 529 | — | — | — |
| Synthetic representative chart | Aries | ✅ 530 | ✅ 530 | ✅ 530 | ✅ 530 | 🟡 225* | 🟡 165* | 🟡 225* |
| Synthetic representative chart | Taurus | ✅ 531 | ✅ 531 | ✅ 531 | ✅ 531 | — | — | — |
| Synthetic representative chart | Leo | ✅ 531 | ✅ 531 | ✅ 531 | ✅ 531 | — | — | — |
| Synthetic representative chart | Sagittarius | ✅ 531 | ✅ 531 | ✅ 531 | ✅ 531 | — | — | — |
| Synthetic representative chart | Virgo | ✅ 531 | ✅ 531 | ✅ 531 | ✅ 531 | — | — | — |

\* Aries investment / gain / loss were copied from the original
Capricorn-native text for the event names both charts share. Not
chart-specifically authored for Aries.

The Cancer rows above were authored against a synthetic representative natal
chart (no birth data — the user opted to skip the kerykeion run and target a
canonical Cancer ascendant). Natal placements used:

- Sun=3rd (Virgo), Moon=2nd (Leo), Mercury=3rd (Virgo), Venus=4th (Libra, own),
  Mars=7th (Capricorn, exalted yogakaraka), Jupiter=6th (Sagittarius, own),
  Saturn=8th (Aquarius, own), Rahu=9th (Pisces), Ketu=3rd (Virgo).

The Aries rows were authored against a synthetic representative chart with
three Mahapurusha-style yogas (Ruchaka Mars-1H, Sasa Saturn-10H) plus an
exalted Mercury in own-sign Virgo 6H (Vipareet) and exalted Venus in 12H:

- Sun=5th (Leo, own), Moon=4th (Cancer, own), Mercury=6th (Virgo, own+exalted),
  Venus=12th (Pisces, exalted), Mars=1st (Aries, own — Ruchaka Yoga),
  Jupiter=9th (Sagittarius, own), Saturn=10th (Capricorn, own — Sasa Yoga),
  Rahu=5th (Leo, conjunct Sun), Ketu=11th (Aquarius).

The Taurus rows were authored against a synthetic representative chart with
three Mahapurusha Yogas (Malavya Venus-1H, Ruchaka Mars-7H, Sasa Saturn-10H),
plus exalted Mercury in own-sign Virgo 5H and four further own-sign placements:

- Sun=4th (Leo, own), Moon=3rd (Cancer, own), Mercury=5th (Virgo, own+exalted),
  Venus=1st (Taurus, own — Malavya Yoga), Mars=7th (Scorpio, own — Ruchaka Yoga),
  Jupiter=11th (Pisces, own), Saturn=10th (Aquarius, own — Sasa Yoga, yogakaraka),
  Rahu=8th (Sagittarius), Ketu=2nd (Gemini).

The Leo rows were authored against a synthetic representative Leo native with
strongly archetypal placements (own-sign / exalted in kendra/trikona):

- Sun=1st (Leo, own — kingly self in lagna), Moon=11th (Gemini),
  Mercury=2nd (Virgo, own), Venus=10th (Taurus, own — Malavya yoga),
  Mars=9th (Aries, own — Ruchaka-style yogakaraka for Leo, ruling 4 and 9),
  Jupiter=5th (Sagittarius, own — 5L in 5H), Saturn=3rd (Libra, exalted),
  Rahu=6th (Capricorn), Ketu=12th (Cancer).

Note: Leo descriptions were authored *before* the "no jargon-preamble" rule
above was finalized for Aries, and follow the older Cancer/Capricorn style
(many lead with "Your Nth lord X..."). Consider a follow-up rewrite pass to
align with the new authoring convention.

The Sagittarius rows were authored against a synthetic representative chart
with a strong archetypal Jupiter-ruled lineup — Hamsa Mahapurusha Yoga in
lagna, Bhadra Mahapurusha Yoga at MC, plus 9L Sun and 5L Mars and 11L Venus
all in own signs in their own houses:

- Sun=9th (Leo, own — Karmadhipati 9L in 9H), Moon=8th (Cancer, own — 8L
  self-disposed), Mercury=10th (Virgo, own + exalted — Bhadra + yogakaraka
  7L+10L), Venus=11th (Libra, own — 11L in 11H gains), Mars=5th (Aries,
  own — 5L in 5H), Jupiter=1st (Sagittarius, own — Hamsa in lagna),
  Saturn=2nd (Capricorn, own — 2L+3L in 2H dhana yoga), Rahu=6th (Taurus —
  enemy-defeat), Ketu=12th (Scorpio — moksha).

The Virgo rows were authored against a synthetic representative chart with
three Mahapurusha-style yogas (Bhadra Mercury-1H own+exalted, Hamsa
Jupiter-4H own, Malavya Venus-7H exalted) plus an own-sign Mars in 8H
(8L-in-8 Vipareet) and Saturn own-sign in 5H (disciplined creative engine):

- Sun=12th (Leo, own), Moon=11th (Cancer, own),
  Mercury=1st (Virgo, own+exalted — Bhadra Yoga),
  Venus=7th (Pisces, exalted — Malavya Yoga),
  Mars=8th (Aries, own — 8L-in-8 Vipareet),
  Jupiter=4th (Sagittarius, own — Hamsa Yoga),
  Saturn=5th (Capricorn, own),
  Rahu=3rd (Scorpio), Ketu=9th (Taurus).

Authoring rule (added per user feedback during Aries authoring): never lead a
description with an astrology-jargon preamble like "Your 5th lord Sun sits
in the 5th in own sign Leo —". Lead directly with the guidance ("You are
wired to be the visible creative principal..."). Reference natal placements
through their *effects*, not as opening labels.

Add new rows here as you complete each ascendant × lens combination.

---

## 10. Cost-saving tips for the next agent

- Aspects (324 per lens) are the long tail. Use tighter ~50–80 word
  descriptions for these; reserve fuller text for rulers/dispositors.
- The phase variants share semantic spine; vary the verbs / focus
  but don't reinvent the meaning each time.
- Group by transit planet (Jupiter aspects → Ketu aspects → ...) and
  do all 36 of one planet in a single Edit call. The file is sorted
  alphabetically by transit planet then natal planet — match that
  order so old/new strings line up cleanly.
- Always run `npm run seed` after each major Edit; it rejects malformed
  entries and prints the entry count per file.

---

## Legacy files still on disk

The July 2026 migration kept one description per key, so some hand-written
alternatives (mostly for Aries) never reached `db/seeds/`. These files hold
that text and are kept only for it. Nothing reads them, and the
`seed_<lens>.js` files no longer run:

- `db/{career,relationship,advice,food}_events.db`
- `db/_aries_{career,relationship,food,advice}.js`
- `db/_authored/relationship.js`
- `db/seed_{career,relationship,investment,advice,food}.js`
- `db/seed_templates.js`
