# Florida trip planner

A small website for choosing holiday activities as a family and working out where to stay.

- **Choose:** 36 activities. Two parents and Claude Sonnet each score them on five levels. A map follows the scrolling: point at an activity, or tap it on a phone, to highlight its pin, or click a pin to go to its activity. Pins show the votes of the selected parent: green for "Like it" and "Must do", orange for "Don't mind", red for "Rather not" and "No way", white for no vote yet.
- **Compare:** the same activities with both parents' scores, the AI's score and the average, highest first. The pins show the average, rounded to the nearest answer.
- **Our trip:** the activities that fit, the hotel areas, and a day-by-day outline.

Votes and names stay in the browser unless you sign in to share them (see below). Download a backup now and then. The map pictures come from OpenStreetMap, which therefore sees the IP address of anyone who opens the Choose page.

## Set up (once)

1. On your GitHub account, create a **public** repository with the default branch `main`.
2. Upload everything in this folder, **including the `.github` folder**. If you use the web page, drag the folder's contents into "Add file > Upload files". **Never upload a `.env` file**: it holds your API key, and the web page does not apply `.gitignore`. Leave out backups of your votes too.
3. In **Settings > Pages**, set Source to **GitHub Actions**.
4. In **Settings > Secrets and variables > Actions**, add two repository secrets:
   - `ANTHROPIC_API_KEY`: a key from the [Claude Console](https://platform.claude.com/). Set a low spending limit there.
   - `FAMILY_CONTEXT`: a few private sentences about the family, such as the children's ages and how well they swim. Sonnet reads this, but it is not published.
5. In the **Actions** tab, open **Publish site** and choose **Run workflow**. The address of the site appears in the finished run.

## Share votes between computers

Votes can be shared through a Supabase database. Each parent can vote on their own computer, and each computer uploads only what it changed.

1. In Supabase, run `supabase/schema.sql` once (SQL Editor). It creates the table and the rules that let only signed-in users read or change it.
2. In Supabase, under Authentication, turn off sign-ups and add the one family user, with its own password.
3. On each computer, open the Choose page, go to **Names and backup**, and sign in with that account.

Signing in on a computer that already has votes replaces them with the family's votes online, if there are any. Download a backup first if you want to keep them. Signing out keeps the votes on that computer but stops sharing them.

Shared votes are stored by Supabase, which only signed-in users can read. Anyone who knows the family password can read and change them. The key in `js/config.js` is public by design; the rules protect the data. Leave both values empty to switch sharing off.

## Refresh the AI scores

On the Choose page, open **What matters to us**, adjust the sliders and press **Refresh AI scores**. GitHub opens with a filled-in issue: submit it while signed in as the repository owner. The new scores appear after two or three minutes.

Issues are public, so keep personal details out of custom criteria. If a run fails, the old scores stay and the issue gets a comment.

## How the trip is chosen

- The three opinions count equally: the planner looks for the trip with the highest total of average scores. A "No way" from a parent removes the activity.
- 11 nights, at least 2 per hotel, up to 5 hotels, starting and ending within 2 hours of Miami airport.
- Day trips stay within 2 hours of driving there and back. Hotel moves stay within 4 hours.
- Each full day holds one main and one light activity. One day is kept free.
- The app recommends the fewest hotels that reach 90% of the best score. You can change the 90%.

Driving times in `data/places.json` are estimates. Prices, opening days and closures in `data/activities.json` change, so check each website before booking.

## Change things

- Activities: `data/activities.json`. Tests expect 36. `lat` and `lng` place the pin on the map.
- Nights, driving limits, hotel areas, driving times: `data/places.json`.
- Tests: `npm test` (Node 22 or later).
- Local preview: `python -m http.server`, then open `http://localhost:8000`.
