# Trip planner

A small website for planning family road trips: Claude finds places to stay and things to do, everyone votes, and the site works out a route.

- **All trips:** the list of trips, and **New project**, a form that creates one.
- **Choose:** each voter scores the activities on five levels, next to Claude Sonnet's opinion. A map shows where they are. Remove what you don't want; you can restore it later.
- **Compare:** everyone's scores and the average, highest first.
- **Our trip:** the activities that fit, the hotel areas, and a day-by-day outline.

## Set up (once)

### Database

1. In Supabase, open the SQL Editor and run these files in order: `supabase/schema.sql`, then `0001` to `0004` in `supabase/migrations/`.
2. Under **Authentication**, turn off sign-ups. Then add one user, with its own password: this is the family's sign-in for the site.

### Research function

1. In Supabase, under **Edge Functions > Secrets**, add:
   - `ANTHROPIC_API_KEY`: a key from the [Claude Console](https://platform.claude.com/). Set a monthly limit there. Each new project and each score refresh is billed to it.
   - `OPENROUTESERVICE_API_KEY`: a free key from [openrouteservice](https://openrouteservice.org/), for places and driving times.
   - `ALLOWED_EMAIL`: the email of the family user. Nobody else can start research.
   - `FAMILY_CONTEXT` (optional): private notes about the family, used when scoring the Florida trip.
2. In this folder, run `npx supabase login`, then `npx supabase functions deploy research --use-api --project-ref <your project's reference>`.

### Website

1. Put this folder in a **public** GitHub repository with the default branch `main`. **Never upload a `.env` file**: it holds your keys.
2. Fill in `js/config.js` with your Supabase address and publishable key.
3. In **Settings > Pages**, set Source to **GitHub Actions**. Every push to `main` publishes the site.

## Create a trip

Press **New project** and fill in the form: name, type of trip, destination, dates (2 to 21 nights), airports, voters and travellers. The research starts straight away and takes several minutes; you can close the page. If it stops, the list says why, and **Try again** continues from the same step.

Afterwards you can still change the trip's name, the voters' names, the terminals and the criteria. For other dates, airports or another destination, create a new project.

Nobody checks the results. Prices, opening days and closures can be wrong, so check each website before booking.

## How the trip is chosen

- Every voter and Sonnet count equally. The planner looks for the trip with the highest total of average scores. A "No way" from a voter removes the activity.
- At least 2 nights per hotel and up to 5 hotels, starting and ending near the airports.
- Day trips stay within 2 hours of driving there and back. Hotel moves stay within 4 hours.
- Each full day holds one main and one light activity. Trips with at least 4 full days keep one day free.
- The site recommends the fewest hotels that reach 90% of the best score.

## Privacy

Trips and votes are stored in Supabase, and only the family's sign-in can read them. Anyone who knows that password can read and change everything. The key in `js/config.js` is public by design; the database rules protect the data. The trip's details, including the children's ages, are sent to Claude. The map pictures come from OpenStreetMap, which sees the IP address of anyone who opens a map.

## Change things

- Tests: `npm test` (Node 22 or later).
- Local preview: `python -m http.server`, then open `http://localhost:8000`.
- Rules of the form: `js/project-form.js`, then `npm run sync-function` and deploy the function again.
- Florida's activities: `data/`, then `npm run florida-sql` and run `0004_florida_data.sql` again.
