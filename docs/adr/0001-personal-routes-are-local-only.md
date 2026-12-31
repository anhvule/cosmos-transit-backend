# Personal routes are local-only

The journal, self-backtest and daily brief hold the owner's birth data and private notes, while the public API has no authentication and its free-tier host has no persistent disk. We decided these routes exist only when switched on for the owner's own machine, serve a single stored owner profile, and are absent from the public deployment; a test pins their absence there.

## Considered Options

- **Hosted with a persistent database**: reachable from a phone anywhere, but puts private data behind an unauthenticated API. Rejected until the API has real authentication.
- **Multi-user journal for app users**: rejected for the same reason; identity today is an opaque device key with no proof of ownership.

## Consequences

- The route set differs between local and production, so the route-surface test must cover both.
- Phone access comes through a messaging prompt that talks to the local machine, not through the public API.
