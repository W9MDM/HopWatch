# Contributing to HopWatch

Thanks for helping. Bug reports, feature ideas, docs fixes and code are all welcome, and you do not
need to be a developer: "this page confused me" is a useful report.

## Report a bug or ask for something

Open an [issue](https://github.com/W9MDM/HopWatch/issues/new/choose). For a bug, the most useful
things are the version (profile menu, or `/api/version`), what you expected, and the diagnostics file
from **Admin -> Settings -> Diagnostics**, which says what ingest and the worker were doing. It holds no
passwords or keys, but look it over before you post it.

Found a security problem? Please do not open a public issue. See [SECURITY.md](SECURITY.md).

## Run it locally

You need Node.js 22.6+ and an empty MySQL 8 or MariaDB 10.5+ database. No radio or broker needed:

```bash
npm run setup      # config, .env, dependencies, migrations
npm run demo       # a made-up mesh to look at
npm run dev        # http://localhost:3000
```

## Send a change

1. Fork, branch, make the change.
2. Run what CI runs: `npm run typecheck`, `npm test`, `npm run build`.
3. Update the doc that describes what you changed (`docs/`).
4. Open a pull request that says what changed and why. A screenshot helps for anything visual.

[CLAUDE.md](CLAUDE.md) holds the full project rules. The ones that surprise people:

- **Receptions, not packets.** One packet heard by five gateways is one packet and five receptions.
  Distance and signal math uses zero-hop receptions only.
- **Settings live in the database** and the admin UI, never in a new environment variable.
- **HopWatch listens by default.** Anything that transmits goes through the armed, rate-limited,
  audited outbox in [docs/tx.md](docs/tx.md).
- **Plain hyphens only**, no em or en dashes, in code, docs and UI text.

HopWatch is [GPL-3.0](LICENSE). By contributing you agree your work is released under the same license.
