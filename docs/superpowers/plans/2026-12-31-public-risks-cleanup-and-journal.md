# Public risks, cleanup, and the personal journal

**Date:** 2026-12-31
**Source:** codebase review and design interview. Vocabulary is in `CONTEXT.md`; the local-only decision is in `docs/adr/0001-personal-routes-are-local-only.md`.

## Direction

Personal-first. Fix the cheap risks to public users, clean up, then build the owner's personal features. The work ships as three pull requests in this order.

## Pull request 1: public risks

| Risk | Where | Fix |
|---|---|---|
| A real-looking AstrologyAPI key is committed, for an engine that was removed | `.env.example` | Replace with a placeholder. The owner revokes the key at the provider; history is not rewritten. |
| The rate limit (100 requests/day per IP) is likely shared by all users, because the app sits behind the host's proxy with no `trust proxy` setting | `server.js` | Set `trust proxy` for the host's hop count. Verify the hop count on the live deployment before relying on it. |
| Bad dates return 500 instead of 400: `new Date(x).toISOString()` throws before validation | `routes/market.js`, `routes/_helpers.js`, `routes/dasha.js` | Validate dates strictly (including impossible ones such as `2026-13-45` and month `2026-13`) and return 400. |
| Birth date, time and coordinates are logged on every request | `services/astrology_kerykeion_bridge.js` | Remove the request and natal-placement logs. |

Tests: bad-date cases for each affected route. They return before the Python engine is called, so they run without kerykeion.

## Pull request 2: cleanup

1. Port the four `getMatchingDatesForMonth` test cases (`tests/verify_event_matching.test.js`) onto `computeFilteredEvents`, confirm with `npm run test:planner`, then delete `getMatchingDatesForMonth` and correct `CLAUDE.md`, which describes it as live.
2. Remove the legacy `db/*_events.db` files and the old `db/seed_*.js` / `db/_*.js` scripts. `db/seeds/` stays as the source of truth.
3. Remove dead code: `useKerykeion`, `calculateTransitReport`, the `axios` dependency, the legacy `lookup` in `db/cosmos.js`.
4. Correct stale comments (the market routes still name the old panel) and misleading names (`makeDebugHandler`, `legacyLensLookup`).
5. Stop Jest from running tests inside `.worktrees/`; untrack `.DS_Store`.

Requires an environment where `npm run test:planner` runs (the WSL setup with `.venv`).

## Pull request 3: journal, self-backtest and daily brief

**Scope.** For the owner alone, with one stored owner profile and a fixed home timezone that sets the day boundary. Local only: the routes are absent from the public deployment, and a test pins that.

**Journal entry.** A 1-5 rating for each of the five Mind & Energy scores, in the score's own direction (5 always means "a lot of this"), plus hours slept and a notable-event flag.

**Blind rule.** The daily brief shows a day's scores only after that day's entry is saved; before that it shows active dasha, milestone events and market signal. The owner declares when an entry is not blind; such entries are saved but excluded from the self-backtest.

**Late entries.** Allowed up to 2 days late if still blind. Older ones are refused. Also refused once a later day has an entry, because neighbouring days score alike (added 2026-12-31, before any entry existed).

**Pass rule, fixed before any data exists.** On the first 60 blind entries of a weights version, a score passes if its rank correlation with the owner's rating is at least 0.2 and beats shuffled-date baselines 95% of the time. All five scores are reported, including failures. Later entries never change the verdict (changed from "at least 60" on 2026-12-31, before any entry existed).

**Context cuts.** Each score is also reported over days with at least 6 hours' sleep, and over days without a notable event. These do not affect the verdict.

**Weight changes.** Each entry keeps the scores as predicted on its day. Changing the Mind & Energy weights starts a new version and restarts the 60-entry count; old versions stay reportable.

**Access.** API plus an MCP tool first. A Telegram evening prompt follows once the entries prove worth keeping.

## Open

- **Favourites endpoint.** Server-side favourites are probably wiped on each deploy (no persistent disk). Policy: if the shipped app still calls `/api/favourites`, keep it until an app release stores favourites on the device, then remove it; otherwise remove it now. Whether the shipped app calls it is not yet confirmed.

## Deferred

- Batching the monthly reading's Python calls (currently one subprocess per date).
- Half-hour timezone offsets (for example +5:30).
- Caching `/api/caution-dates`, which depends only on year and level.
- Trade journal overlay (rejected for now).
