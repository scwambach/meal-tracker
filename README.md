# Meal Tracker

A phone-first web app that shows what you've eaten, with estimated calories and macros, and how much you have left for the day and the week. Meals, workouts and weigh-ins are added by Claude through the site's built-in MCP server at `/mcp`, which you add to Claude as a custom connector.

Hosted on Netlify. Data lives in [Netlify Blobs](https://docs.netlify.com/build/data-and-storage/netlify-blobs/), so there's no database to set up. No photos are ever stored.

## What it does

- **Ask Claude**: the button above the tab bar opens a chat with Claude right in the app. Type what you ate or did, or attach photos of food, labels or workout screens. Claude estimates the calories and macros, asks if something's unclear, and logs it with the same tools the claude.ai connector uses. You can also ask "how much do I have left?" or "that was two slices, not one". Photos are shrunk on your phone before sending and are never stored.
- **Today**: two rings, one for calories left against your daily goal and an **Adjusted** one that spreads what's left of the weekly allotment over the remaining days (with how much you've banked; from Dec 13, 2026 the first person's ring only adds half of what's banked, set by `bankShare` in `netlify/lib/users.ts`). The second person has only the first ring, with that day's workout burn added to the goal. Below them, what you've eaten this week, then macro progress and a bar per day. Swipe left or right to change days.
- **Workouts**: calories burned this week, a bar per day, and every workout Claude has logged, with the duration, intensity and assumptions behind each estimate. A quarter of the calories you burn is added to that week's calorie allotment (burn estimates run high, so only a small share counts). Your daily goal stays the same. The second person (`fullEatBack` in `netlify/lib/users.ts`) instead gets back everything they burn, added to that day's goal and to the week.
- **Weight**: your current weight, how much it's changed, and a line chart over 1 month, 3 months, 1 year or all time (drag or tap the chart to read any day). Log weigh-ins from here (decimals are fine) or by telling Claude. The latest weigh-in automatically updates the weight on your Goals, so your targets follow your weight.
- **History**: every day you've logged, with how far it was over or under your goal.
- **Goals**: enter your sex, age, height, weight, activity level and how fast you want to lose. Your daily and weekly calorie and macro targets update live as you type.
- **Claude instructions** (bottom of Goals): each person's own rules for how Claude logs for them, in plain language ("List each food separately", "My keto bread is 35 cal a slice"). Ask Claude and the Claude connector both follow them, from the next message, with no deploy. Until you save some, it's your `DIET_NOTE`.
- Tap any meal to see its item-by-item breakdown and the assumptions Claude made.
- Meals, workouts and weigh-ins can be deleted from the app. You're asked to confirm first.
- **Two people**: each person has their own passcode and their own Claude connector, and sees only their own meals, workouts, weigh-ins and goals. The app asks for your passcode once per device; **Sign out on this device** at the bottom of Goals lets someone else sign in.

On iPhone, open the site in Safari and tap Share → **Add to Home Screen** so it runs full-screen like an app. On Android, use Chrome's menu → **Install app**.

### How goals are calculated

Your resting burn is estimated with the Mifflin–St Jeor equation, then multiplied by your activity level. Each pound per week you want to lose takes 500 kcal a day off that. The goal never goes below 1,500 kcal (male) or 1,200 kcal (female). Protein is set to about 1.8 g per kg of body weight (capped at 35% of calories), fat to 28% of calories, and carbs get the rest.

## Pieces

- `public/` is the app: static HTML, CSS and JS that read from the API.
- `netlify/functions/meals.mts` is the API.
  - `GET /api/meals?from=YYYY-MM-DD&to=YYYY-MM-DD`, `GET /api/meals/:id`, `POST /api/meals`, `PATCH /api/meals/:id` and `DELETE /api/meals/:id`.
  - `/api/workouts` and `/api/weights` (plus `/:id`) work the same way, for workouts and weigh-ins.
  - `GET /api/profile` returns your profile and computed targets; `PUT /api/profile` saves it.
  - Every request needs `Authorization: Bearer <passcode>` and only sees that person's data. `MEAL_API_TOKEN` also works, as the first person.
- `netlify/lib/meals.ts` holds the meal schema and storage. Totals are computed on the server from each meal's items.
- `netlify/lib/workouts.ts` and `netlify/lib/weights.ts` hold the workout and weigh-in schemas. Weigh-ins also keep the profile's weight in sync.
- `netlify/lib/records.ts` and `netlify/lib/crud.ts` hold the date-keyed storage and REST handler that meals and workouts share.
- `netlify/lib/goals.ts` holds the profile schema and goal math.
- `netlify/lib/users.ts` lists the two people and scopes storage to whoever is signed in. The first person uses the original store names (`meals`, `settings`, ...); the second person's stores end in `-user2`.
- `netlify/functions/mcp.mts` is the MCP server Claude connects to, and `netlify/lib/mcp.ts` holds its tools. They read and write storage directly rather than going through the API.
- `netlify/functions/chat.mts` (`POST /api/chat`, needs a passcode) and `netlify/lib/assistant.ts` power Ask Claude. They call the Claude API with the MCP tools connected in-process, so the app and the connector behave the same. Each request runs at most about 40 seconds of the turn, and the app calls again to continue if needed. `public/chat.js` is the chat UI; the conversation lives only in the browser tab and starts fresh each day (the server adds a summary of what's logged today instead).
- Before estimating a meal, Claude calls the `find_foods` tool to see how you logged the same foods before (last 120 days) and reuses those names and numbers, so a food is logged the same way every time. Each food and drink is its own item.
- `netlify/lib/route.ts` picks the model for each message: **Claude Haiku 5.5** for plain logging ("had a banana", "make that 2 servings"), **Claude Sonnet 5.5** for photos, questions, planning and restaurant meals. Messages naming a restaurant, brand or packaged food (Chipotle, Amy's, Trader Joe's, "frozen"…) go to Sonnet **with web search**, to look up real nutrition facts; search is left off otherwise because offering it adds ~6,000 tokens to a request. Edit the `NEEDS_THINKING` and `NEEDS_SEARCH` lists to tune it. Every API call writes a `chat_usage` line to the function logs (Netlify → Logs → Functions → chat) with the model, tokens, cache hits and an estimated cost.
- `public/budget.js` holds the weekly budget math (including how much workout burn is added back), shared by the app and the MCP tools.

## Deploy

1. Push this repo to GitHub and import it in Netlify (no build settings needed; `netlify.toml` covers them).
2. In **Site configuration → Environment variables**, set:
   - `MEAL_API_TOKEN`: a long random string, e.g. `openssl rand -hex 32`, for writing to the API directly.
   - `SITE_PASSCODE`: the first person's passcode, typed once per device.
   - `MCP_AUTH_TOKEN`: another long random string, for the first person's Claude connector. The MCP endpoint refuses every request until it's set.
   - `USER2_PASSCODE` and `USER2_MCP_TOKEN`: the same two values for the second person. Their passcode must differ from the first person's. Leave these unset for a single-person site.
   - `DIET_NOTE` and `USER2_DIET_NOTE` (optional): the starting text for each person's Claude instructions, used until they save their own on the Goals page. The first person defaults to "Leans plant-based."; the second has none unless set.
   - `ANTHROPIC_API_KEY`: an API key from https://console.anthropic.com, for Ask Claude. API usage is billed by Anthropic separately from a Claude subscription. Without it, everything else works and Ask Claude says it isn't set up.
   - `TIMEZONE`: your IANA time zone, e.g. `America/Chicago`. Netlify runs in UTC, so without this Claude's "today" rolls over at the wrong time.
3. In Claude, each person adds a custom connector with their own URL: `https://<your-site>.netlify.app/mcp/<MCP_AUTH_TOKEN>` for the first person, `/mcp/<USER2_MCP_TOKEN>` for the second. Clients that can send headers can instead use `/mcp` with `Authorization: Bearer <token>`.

## Tests

```bash
npm test
```

checks the model routing for free. `ANTHROPIC_API_KEY=... npm run test:live` also sends a simple log, a planning question and (with `-- --photo food.jpg`) a photo to the real API, checks which model answered, and prints the replies and costs. It costs a few cents and uses a throwaway test user in local storage.

## Local development

```bash
npm install
printf 'MEAL_API_TOKEN=dev\nSITE_PASSCODE=1234\n' > .env
npx netlify-cli dev
```

The site runs at http://localhost:8888, with Blobs in local sandbox mode. Add `MCP_AUTH_TOKEN=dev` to `.env` to try the MCP server at http://localhost:8888/mcp/dev.

## Privacy note

Every API call needs a passcode, so the log is only visible to the person signed in. The page itself (HTML, CSS, JS) is public, but it has no data in it. Ask Claude uses one `ANTHROPIC_API_KEY` for both people.
