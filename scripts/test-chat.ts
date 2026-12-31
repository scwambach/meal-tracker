// Tests for Ask Claude's model routing and each person's calorie budget rules.
//
//   node scripts/test-chat.ts                      routing and budget checks only (free, no API calls)
//   npm run test:live                              also sends real messages to the Claude API
//   npm run test:live -- --photo x.jpg             and a photo of food
//
// Live mode needs ANTHROPIC_API_KEY (in your environment or .env) and costs a few cents. It logs to a throwaway test user in a
// local, temporary Blobs store, never to the real site's data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HAIKU, SONNET, pickModel } from "../netlify/lib/route.ts";
import { computeTargets } from "../netlify/lib/goals.ts";
import { users, withUser as asUser } from "../netlify/lib/users.ts";
import { budgetFor } from "../public/budget.js";

const args = process.argv.slice(2);
let failed = 0;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

// ---- routing (free) ----
// [message, has photo, expected model, expected web search]
const cases: [string, boolean, string, boolean][] = [
  ["had a banana", false, HAIKU, false],
  ["log my elliptical, 30 min", false, HAIKU, false],
  ["2 slices protein bread with butter", false, HAIKU, false],
  ["make that 2 servings", false, HAIKU, false],
  ["I had leftovers from last night", false, HAIKU, false],
  ["", true, SONNET, false],
  ["here's my lunch", true, SONNET, false],
  ["how many calories do I have left this week", false, SONNET, false],
  ["should I order the salmon or the tacos", false, SONNET, true],
  ["should I have the salmon or the tacos", false, SONNET, false],
  ["what if I eat 2000 tomorrow", false, SONNET, false],
  ["project my weight for next month", false, SONNET, false],
  ["plan my day", false, SONNET, false],
  ["split last night's dinner across two days", false, SONNET, false],
  ["is this ok?", false, SONNET, false],
  ["got a burrito bowl at Chipotle", false, SONNET, true],
  ["had an Amy's bean burrito", false, SONNET, true],
  ["had an amys bean burrito", false, SONNET, true],
  ["Trader Joe's cauliflower gnocchi, half the bag", false, SONNET, true],
  ["frozen veggie lasagna for dinner", false, SONNET, true],
  ["oat milk latte from Starbucks", false, SONNET, true],
];
console.log("Routing");
for (const [text, hasImage, wantModel, wantSearch] of cases) {
  const got = pickModel({ text, hasImage });
  const ok = got.model === wantModel && got.webSearch === wantSearch;
  const want = `${wantModel}${wantSearch ? " + search" : ""}`;
  check(`${JSON.stringify(text)}${hasImage ? " + photo" : ""} -> ${want}`, ok, ok ? "" : `got ${got.model}${got.webSearch ? " + search" : ""}`);
}

// ---- calorie budgets (free) ----
console.log("\nCalorie budgets");
const targetsOf = (id: string) => ({
  ...asUser(users().find((u) => u.id === id)!, () =>
    computeTargets({ sex: "female", age: 40, height_cm: 168, weight_kg: 70, activity: "light", pace: "moderate", units: "imperial", week_start: "monday" }),
  ),
  daily_calories: 1700,
});
const [one, two] = [targetsOf(""), targetsOf("user2")];
const monday = { burnedToday: 0, burnedBefore: 0, eatenBefore: 0, daysBefore: 0, daysLeft: 7 };
const tuesday = { ...monday, daysBefore: 1, daysLeft: 6 };
const same = (label: string, got: number, want: number) => check(label, got === want, `got ${got}, want ${want}`);
same("first user: 500 burned adds 125 that day", budgetFor(one, { ...monday, burnedToday: 500 }).dayGoal, 1825);
same("first user: 500 burned adds 125 that week", budgetFor(one, { ...monday, burnedToday: 500 }).weekGoal, 7 * 1700 + 125);
same("first user: 300 over comes off the next 6 days", budgetFor(one, { ...tuesday, eatenBefore: 2000 }).dayGoal, 1650);
same("first user: eating under doesn't raise the next day", budgetFor(one, { ...tuesday, eatenBefore: 1200 }).dayGoal, 1700);
same("second user: 500 burned adds 500 that day", budgetFor(two, { ...monday, burnedToday: 500 }).dayGoal, 2200);
same("second user: going over doesn't lower the next day", budgetFor(two, { ...tuesday, eatenBefore: 2000 }).dayGoal, 1700);

// Random weeks: eat anything for the first few days, then to each day's goal. The week must not end over,
// unless those first days alone already ate the whole week.
let [over, impossible] = [0, 0];
for (let run = 0; run < 20000; run++) {
  let [eatenBefore, burnedBefore, weekGoal, eatenFree] = [0, 0, 0, 0];
  const free = Math.floor(Math.random() * 7);
  for (let d = 0; d < 7; d++) {
    const burnedToday = Math.random() < 0.5 ? Math.round(Math.random() * 900) : 0;
    const b = budgetFor(one, { burnedToday, burnedBefore, eatenBefore, daysBefore: d, daysLeft: 7 - d });
    eatenBefore += d < free ? Math.round(Math.random() * 3000) : b.dayGoal;
    if (d < free) eatenFree = eatenBefore;
    burnedBefore += burnedToday;
    weekGoal = b.weekGoal;
  }
  if (eatenFree > weekGoal) impossible++;
  else if (eatenBefore > weekGoal + 7) over++; // a few kcal of rounding
}
check("random weeks are nearly all recoverable", impossible < 1000, `${impossible} already over before the ring was followed`);
same("first user: weeks that end over after eating to the ring (20,000 random weeks)", over, 0);

// ---- live (costs money) ----
if (args.includes("--live")) {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("\n--live needs ANTHROPIC_API_KEY set.");
    process.exit(1);
  }
  const { BlobsServer } = await import("@netlify/blobs/server");
  const dir = mkdtempSync(join(tmpdir(), "meal-tracker-test-"));
  const blobs = new BlobsServer({ directory: dir, token: "test", port: 8976 });
  await blobs.start();
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(
    JSON.stringify({ edgeURL: "http://localhost:8976", uncachedEdgeURL: "http://localhost:8976", siteID: "test", token: "test" }),
  ).toString("base64");

  const { chat } = await import("../netlify/lib/assistant.ts");
  const { saveProfile, saveInstructions, getInstructions } = await import("../netlify/lib/goals.ts");
  const { createMeal, listMeals } = await import("../netlify/lib/meals.ts");
  const { withUser } = await import("../netlify/lib/users.ts");
  const user = { id: "livetest", dietNote: "Leans plant-based.", eatBack: 0.25, carryOverage: true };
  const { nowLocal } = await import("../netlify/lib/mcp.ts");
  const shift = (days: number) => new Date(Date.parse(nowLocal().date + "T12:00:00Z") + days * 864e5).toISOString().slice(0, 10);

  type Msg = Parameters<typeof chat>[0][number];
  /**
   * Sends one message and follows the turn to the end (the app calls again while done is false).
   * Pass `history` to continue a conversation; it's appended to, like the app does.
   */
  async function send(content: Msg["content"], history: Msg[] = []) {
    history.push({ role: "user", content });
    for (let round = 0; round < 4; round++) {
      const r = await chat(history);
      history.push(...r.messages);
      if (r.done) {
        const last = r.messages.at(-1);
        const text = Array.isArray(last?.content)
          ? last.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim()
          : "";
        return { model: r.model, webSearch: r.webSearch, changed: r.changed, text };
      }
    }
    throw new Error("turn didn't finish in 4 rounds");
  }

  try {
    await withUser(user, async () => {
      await saveProfile({ sex: "male", age: 40, height_cm: 180, weight_kg: 88, activity: "light", pace: "moderate", units: "imperial", week_start: "monday" });
      console.log("\nLive (each API call's token usage and cost is logged as a chat_usage line)");

      const simple = await send("had a banana");
      check("simple log uses Haiku and logs it", simple.model === HAIKU && simple.changed, simple.model);
      console.log(`      reply: ${simple.text}\n`);

      // Instructions default to the diet note until saved.
      check("instructions default to the diet note", (await getInstructions()) === "Leans plant-based.");

      // History like the real log: keto bread at 40/slice, Country Crock at 100/tbsp.
      const past = shift(-3);
      await createMeal({ date: past, time: "08:00", meal_type: "breakfast", title: "Keto toast with plant butter", confidence: "high", assumptions: [],
        items: [
          { name: "Keto bread, toasted", portion: "2 slices", calories: 80, protein_g: 10, carbs_g: 12, fat_g: 2, fiber_g: 10 },
          { name: "Country Crock Plant Butter", portion: "1 tbsp", calories: 100, protein_g: 0, carbs_g: 0, fat_g: 11 },
        ] });

      // Itemizing, reusing past numbers, then a correction in the same chat (follow-ups replay
      // earlier turns with their thinking blocks).
      const convo: Msg[] = [];
      const toast = await send("had 2 slices of keto bread with 1 tbsp country crock butter for breakfast", convo);
      console.log(`      reply: ${toast.text}\n`);
      const today = shift(0);
      let [logged] = (await listMeals(today, today)).filter((m) => /keto/i.test(JSON.stringify(m)));
      const bread = () => logged?.items.find((i) => /bread/i.test(i.name));
      const butter = () => logged?.items.find((i) => /butter|crock/i.test(i.name) && !/bread/i.test(i.name));
      check("bread and butter logged as separate items", !!bread() && !!butter(), logged ? logged.items.map((i) => `${i.name}: ${i.calories}`).join("; ") : "nothing logged");
      check("numbers reused from history (80 + 100)", bread()?.calories === 80 && butter()?.calories === 100, `${bread()?.calories} + ${butter()?.calories}`);

      const fix = await send("the keto bread is 35 cal a slice", convo);
      console.log(`      reply: ${fix.text}\n`);
      const todays = (await listMeals(today, today)).filter((m) => /keto/i.test(JSON.stringify(m)));
      logged = todays[0];
      check("correction updates the same meal", todays.length === 1, `${todays.length} keto meals today`);
      check("only the bread changes (70), butter stays 100", bread()?.calories === 70 && butter()?.calories === 100, `${bread()?.calories} + ${butter()?.calories}`);

      const third = await send("how much do I have left today?", convo);
      check("third message, switching to Sonnet, works", third.model === SONNET && third.text.length > 0, third.model);

      // The user's own instructions are followed.
      await saveInstructions("Always call a banana a 'nana' in the item name.");
      const nana = await send("had a banana");
      const [nanaMeal] = (await listMeals(today, today)).filter((m) => /nana/i.test(JSON.stringify(m)) && !/keto/i.test(JSON.stringify(m)));
      check("saved instructions are followed", !!nanaMeal?.items.some((i) => /\bnana\b/i.test(i.name)), nanaMeal?.items.map((i) => i.name).join(", ") ?? nana.text);

      const question = await send("should I have the salmon or the tacos for dinner?");
      check("planning question uses Sonnet without search", question.model === SONNET && !question.webSearch, question.model);
      console.log(`      reply: ${question.text}\n`);

      const photoPath = args[args.indexOf("--photo") + 1];
      if (args.includes("--photo") && photoPath) {
        const data = readFileSync(photoPath).toString("base64");
        const media_type = photoPath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
        const photo = await send([
          { type: "image", source: { type: "base64", media_type, data } },
          { type: "text", text: "lunch" },
        ]);
        check("photo uses Sonnet", photo.model === SONNET, photo.model);
        console.log(`      reply: ${photo.text}\n`);
      } else {
        console.log("SKIP  photo test (pass --photo path/to/food.jpg to run it)");
      }
    });
  } finally {
    await blobs.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
