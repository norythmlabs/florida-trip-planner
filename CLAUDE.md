# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A static website (plain HTML, CSS and ES modules, no build step or linter) where two parents and Claude Sonnet score 47 Florida activities, and a planner turns the scores into a trip. Hosted on GitHub Pages. README.md covers setup and the trip rules.

## Commands

- All tests: `npm test` (Node 22 or later; no `npm install` needed)
- One file: `node --test tests/score.test.mjs`
- One test: `node --test --test-name-pattern="retried once" tests/score.test.mjs`
- Local preview: `python -m http.server`, then http://localhost:8000. Modules do not load over `file://`.
- `npm run score` makes a paid API call and overwrites `data/ai-scores.json`. It needs `npm ci`, `ANTHROPIC_API_KEY`, and `ISSUE_BODY` containing a fenced `json` block of criteria; `FAMILY_CONTEXT` is optional. It does not load `.env`.

## Architecture

**Pages.** `projects.html` (the list of trips, `js/projects.js`) is the front door. `index.html` (Choose), `compare.html` (Compare) and `plan.html` (Our trip) are mostly empty containers, and each shows one trip given as `?project=<id>`. Their scripts load `data/*.json` and fill elements by id, so ids must be renamed in both places. Every trip page first passes the **gate** (`js/gate.js`): without a sign-in it replaces `<main>` with a sign-in form, and it adds `?project=` to every link to a trip page. Trips are stored in Supabase (`projects`, `votes`; schema in `supabase/schema.sql` and `supabase/migrations/`). `js/store.js` keeps a local copy per trip, under the key `florida-planner-v1:<id>`; the Florida trip's id is `FLORIDA` there, and its old single-trip copy is read once. **Sync** (`js/sync.js`, config in `js/config.js`) pulls and pushes one trip at a time. A trip has three parts: `settings` (the `projects` row) and one votes part per voter. A device uploads only the parts it changed since its last sync (its record is `florida-planner-synced:<id>`), and downloads the rest. `store.save()` triggers uploads; `startSync(id, …)` pulls, and each page redraws or reloads when the database brings in changes. `plan()` holds the decision logic and is tested alone. Sync uses plain `fetch` with no library; a refresh is shared between concurrent requests, because a refresh token works only once. `store.js` also validates backups (`florida-votes-*.json`, ignored by git) and holds the helpers the pages share. `js/card.js` holds the parts of a card common to Choose and Compare. Renaming the `florida-planner-v1` prefix would abandon everyone's saved votes on this device. Its criteria limits must match `parseCriteria` in `scripts/score.mjs`.

**Map.** `js/map.js` draws one pin per activity with Leaflet 1.9.4, a copy of which is in `js/vendor/leaflet/`. It is a classic script that sets `window.L`, so `index.html` loads it before `choose.js`. If it does not load, the map is hidden and the page works without it. Pin colours show the selected parent's votes on Choose and the average on Compare (green yes, orange "Don't mind", red no, white no vote), so a highlighted pin changes only its size and edge. Clicking a pin scrolls to its card and resets the filters if they hide it. The map sticks below the voter strip, whose measured height is in the CSS variable `--voter-height`. Tiles come from OpenStreetMap: its policy requires the visible credit and forbids prefetching. `tests/map.test.mjs` covers only the coordinates, so check hovering and scrolling in a browser.

**Planner.** `js/planner.js` holds the trip logic, and the tests import it directly under Node, so keep the DOM out of it. It works from the neighbour-to-neighbour driving times and the limits in `data/places.json`. The AI and the two parents count equally, but only a parent's -2 is a veto. Compare and Our trip both take averages from `combine`, so keep it that way; `averageLevel` rounds one to a level for its colour. `buildPlan` assigns main activities by matching, not greedily, and a test compares it with brute force.

**AI scoring.** The site has no backend, so a GitHub issue carries the request:

1. The Choose page opens a prefilled issue titled `[AI scores]…`, with the criteria in a fenced `json` block.
2. `.github/workflows/score.yml` runs only if the repository owner opened it.
3. `scripts/score.mjs` validates the criteria, calls Sonnet and checks that every activity is scored exactly once. An unusable reply is retried once; API errors are left to the SDK's own retries. Nothing is written unless every check passes.
4. The workflow commits `data/ai-scores.json`, then calls `deploy.yml` directly, because commits made by a workflow do not trigger it.

`deploy.yml` runs the tests, then publishes only `index.html`, `compare.html`, `plan.html`, `projects.html`, `css/`, `js/` and `data/`. A new top-level file or folder must be added to its `cp` line.

## Data rules

- Activity ids are the keys in `ai-scores.json`. After adding, renaming or removing an activity, the scores need a refresh, and `data.test.mjs` and `score.test.mjs` expect exactly 47.
- Activity `tags` must be keys of `weights` in `data/criteria.json`. The issue's criteria must have exactly those keys.
- `lat` and `lng` are the venue itself, for the map. `place` is only the point used for driving times: Dry Tortugas is pinned on its island, but its `place` is `key-west`.
- An activity's `place` must be connected in `places.json` and within a 120-minute round trip of a hotel area.

## Privacy

The repository, its issues and everything in `data/` are public. Shared votes live in Supabase, and only signed-in users can read them (`supabase/schema.sql`, `supabase/migrations/`). The old `family_votes` table is kept as a backup until the new pages are proven. The publishable key in `js/config.js` is public by design: row-level security is what protects the data, so never put the secret key in the site. Family details belong only in the `FAMILY_CONTEXT` secret, and the system prompt in `score.mjs` tells Sonnet not to repeat them. Workflows pass the issue body as an environment variable, never inside a command.

## Conventions

Use the `fun-comments` skill whenever you write or change code: detailed comments with some humour, but serious ones for security, secrets and error handling.
