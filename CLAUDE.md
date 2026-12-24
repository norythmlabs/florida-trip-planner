# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

A static website (plain HTML, CSS and ES modules, no build step or linter) for planning family road trips. The family creates a trip with a form; a Supabase Edge Function researches it with Claude Sonnet; one to six voters and Sonnet score the activities; a planner turns the scores into a route. Hosted on GitHub Pages. README.md covers setup and the trip rules.

## Commands

- All tests: `npm test` (Node 22 or later; no `npm install` needed)
- One file: `node --test tests/research.test.mjs`
- One test: `node --test --test-name-pattern="retried once" tests/research.test.mjs`
- Local preview: `python -m http.server`, then http://localhost:8000. Modules do not load over `file://`.
- `npm run sync-function` copies `js/project-form.js` into the server function. Run it after every change to that file; a test fails otherwise.
- `npm run florida-sql` regenerates `supabase/migrations/0004_florida_data.sql` from `data/`.
- Deploy the function: `npx supabase functions deploy research --use-api`. A push to `main` publishes only the website.

## Architecture

**Pages.** `projects.html` (the list of trips) is the front door, and `new.html` creates one. `index.html` (Choose), `compare.html` (Compare) and `plan.html` (Our trip) are mostly empty containers, and each shows one trip given as `?project=<id>`. Their scripts fill elements by id, so ids must be renamed in both places. Every page first passes the **gate** (`js/gate.js`): without a sign-in it replaces `<main>` with a sign-in form.

**Data.** Everything about a trip is in Supabase (`supabase/schema.sql`, then `supabase/migrations/` in order): `projects`, `places`, `activities`, `jobs` (research progress) and `votes`. `js/trip.js` reads the researched part and calls the server function. The site can update only a few columns, granted in `0003_new_projects.sql`; the function writes the rest. `js/store.js` keeps a local copy of votes and settings per trip, under `florida-planner-v1:<id>`; renaming that prefix would abandon votes saved on a device. Voters are `p1` to `p6` everywhere.

**Sync** (`js/sync.js`, config in `js/config.js`) handles votes and settings, one trip at a time, as parts: `settings` plus one part per voter. A device uploads only the parts it changed since its last sync and downloads the rest. `store.save()` triggers uploads; `startSync(id, …)` pulls. `plan()` holds the decision logic and is tested alone. A token refresh is shared between concurrent requests, because a refresh token works only once. The database does not keep the key order of JSON, so compare objects with sorted keys.

**Research** (`supabase/functions/research/`). `index.ts` checks the sign-in and connects the real services; `steps.js` has the logic, with the database, Claude and maps passed in, so Node tests it with stand-ins.

- Steps: `areas`, `sites` (one run per area), `locate`, `score`, `done`. Supabase stops a run after 400 seconds, so each run does one step, saves it in `jobs`, and calls the function again for the next. A lease in `jobs` stops two runs paying for the same step. "Try again" continues from the failed step.
- Nobody reviews the results. A site is therefore kept only if its link was in the search results and the map service knows it by name (`nameMatch`) inside the region. Coordinates never come from Claude.
- An unusable answer from Claude is retried once; API errors are left to the SDK.
- Errors shown to users are written in `messageFor` or `explain`. Anything else only goes to the function's log.

**Map.** `js/map.js` draws one pin per activity with Leaflet 1.9.4, a copy of which is in `js/vendor/leaflet/`. It is a classic script that sets `window.L`, so the pages load it before their own script. If it does not load, the map is hidden and the page works without it. Pin colours show the selected parent's votes on Choose and the average on Compare (green yes, orange "Don't mind", red no, white no vote), so a highlighted pin changes only its size and edge. Clicking a pin scrolls to its card and resets the filters if they hide it. The map sticks below the voter strip, whose measured height is in the CSS variable `--voter-height`. Tiles come from OpenStreetMap: its policy requires the visible credit and forbids prefetching. `tests/map.test.mjs` covers only the coordinates, so check hovering and scrolling in a browser.

**Planner.** `js/planner.js` holds the trip logic, and the tests import it directly under Node, so keep the DOM out of it. It works from the neighbour-to-neighbour driving times and the limits in the trip's `places`. The AI and every voter count equally, but only a voter's -2 is a veto. The first and last hotels are near the arrival and departure airports. Compare and Our trip both take averages from `combine`, so keep it that way; `averageLevel` rounds one to a level for its colour. `buildPlan` assigns main activities by matching, not greedily, and a test compares it with brute force.

`deploy.yml` runs the tests, then publishes only the five pages, `css/`, `js/` and `data/airports.json`. A new top-level file or folder must be added to its `cp` line.

## Florida data

The first trip was made by hand. Its source is `data/activities.json`, `places.json`, `criteria.json` and `ai-scores.json`; the site reads it from the database. After a change, run `npm run florida-sql` and then the SQL file in Supabase.

- `data.test.mjs` expects exactly 47 activities. Their `tags` must be keys of `weights` in `data/criteria.json`.
- `lat` and `lng` are the venue itself, for the map. `place` is only the point used for driving times: Dry Tortugas is pinned on its island, but its `place` is `key-west`.
- An activity's `place` must be connected in `places.json` and within a 120-minute round trip of a hotel area.

## Privacy

The repository and everything in `data/` are public. Trips and votes live in Supabase, and only signed-in users can read them. The old `family_votes` table is kept as a backup until the new pages are proven. The publishable key in `js/config.js` is public by design: row-level security protects the data, so never put the secret key in the site. The Anthropic and map keys, `ALLOWED_EMAIL` and `FAMILY_CONTEXT` (private notes, used for Florida only) are Supabase secrets. The prompt in `scoring.js` tells Sonnet not to repeat private details.

## Conventions

Use the `fun-comments` skill whenever you write or change code: detailed comments with some humour, but serious ones for security, secrets and error handling.
