# Personal journal

A daily journal, a self-backtest of the Mind & Energy scores against it, and a
daily brief. For the owner's own machine only: these routes have no
authentication and serve private data.

## Setup

1. Copy the example profile and fill in your own details. The copy is ignored
   by git and Docker.

   ```bash
   cp db/owner-profile.example.json db/owner-profile.json
   ```

   | Field | Meaning |
   |---|---|
   | `name` | Any non-empty text |
   | `birthDate`, `birthTime` | `YYYY-MM-DD` and 24-hour `HH:MM`, local time at birth |
   | `latitude`, `longitude` | Birthplace, in decimal degrees |
   | `timezone` | IANA timezone of the birthplace, e.g. `Europe/London` |
   | `homeTimezone` | IANA timezone that decides when your day ends |

2. Add `PERSONAL_ROUTES=1` to `.env` and start the server with `npm run dev`.

The routes are never mounted when `NODE_ENV=production` or when `RENDER` is
set. While they are mounted, the whole server listens on `127.0.0.1` only, so
other devices cannot reach it, and the personal routes refuse any `Host` other
than `localhost`, `127.0.0.1` or `[::1]`.

| Variable | Default |
|---|---|
| `OWNER_PROFILE_PATH` | `db/owner-profile.json` |
| `JOURNAL_DB_PATH` | `db/journal.db` |

Only the default locations are ignored by git and Docker. If you move the files,
keep them outside the repository. `db/journal.db` is the only copy of your
journal, so back it up. Copies in `db/` whose names start with `journal.db` are
ignored too.

## Journal entry

```bash
curl -X POST http://localhost:3000/api/personal/journal \
  -H 'Content-Type: application/json' \
  -d '{"ratings": {"overthinking": 2, "vitality": 4, "focus": 3, "irritability": 1, "steadiness": 4},
       "hoursSlept": 7.5, "notableEvent": false}'
```

- Ratings are whole numbers from 1 to 5. 5 always means "a lot of this".
- `date` defaults to today. You can enter a day up to 2 days late if you have
  not seen its scores and no later day has an entry. Neighbouring days score
  alike, so enter missed days oldest first.
- Set `"notBlind": true` if you saw the day's scores first, for example through
  `/api/mind-energy-monthly`. The entry is saved but left out of the
  self-backtest. Late entries must be blind.
- One entry per date, and no edits: the response shows the day's scores.

`GET /api/personal/journal` lists all entries, oldest first.

## Daily brief

`GET /api/personal/daily-brief?date=YYYY-MM-DD` (default today) returns the
active dasha, milestone events and market signal. Until that date's entry is
saved, `scores` is `null` and `scoresHidden` is `true`.

## Self-backtest

`GET /api/personal/self-backtest` reports each weights version separately, using
blind entries only. Below 60 entries it shows only the count. At 60 it gives a
final verdict on those first 60; later entries are counted but never change it. A
score passes if its Spearman correlation with your rating is at least 0.2 and beats at
least 95% of 10,000 shuffles of the dates. All five scores are reported, along
with two context cuts that do not affect the verdict: days with at least 6 hours
of sleep, and days without a notable event.

Read a pass with care. In simulations with ratings unrelated to the scores:

- One score passes by luck about 4% of the time at 60 entries, and at least one
  of the five about 23% of the time.
- Luck passes more often if your mood carries over from day to day (about 9% to
  17% per score).

Neighbouring days often have similar scores, so yesterday's scores are always a
hint about today's. The order rule stops a later day's scores from hinting at an
earlier one, but catching up several days at once still gives a hint.

Each weights version gets its own verdict, so trying many versions is another way
to pass by luck.

Changing `WEIGHTS` or `BASE` in `services/mind-energy.js` starts a new version
and a new count. If you change the scoring logic instead, bump `SCORING_VERSION`
in `services/scoring-version.js` by hand.
