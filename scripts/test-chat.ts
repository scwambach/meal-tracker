// Tests for Ask Claude's model routing.
//
//   node scripts/test-chat.ts                      routing checks only (free, no API calls)
//   npm run test:live                              also sends real messages to the Claude API
//   npm run test:live -- --photo x.jpg             and a photo of food
//
// Live mode needs ANTHROPIC_API_KEY (in your environment or .env) and costs a few cents. It logs to a throwaway test user in a
// local, temporary Blobs store, never to the real site's data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HAIKU, SONNET, pickModel } from "../netlify/lib/route.ts";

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
  const { saveProfile } = await import("../netlify/lib/goals.ts");
  const { withUser } = await import("../netlify/lib/users.ts");
  const user = { id: "livetest", dietNote: "Leans plant-based." };

  type Msg = Parameters<typeof chat>[0][number];
  /** Sends one message and follows the turn to the end (the app calls again while done is false). */
  async function send(content: Msg["content"]) {
    const history: Msg[] = [{ role: "user", content }];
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
