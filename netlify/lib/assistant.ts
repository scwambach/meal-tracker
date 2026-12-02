import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { INSTRUCTIONS, TIMEZONE, createServer, nowLocal, progress } from "./mcp.ts";
import { HAIKU, SONNET, pickModel, type ChatModel } from "./route.ts";
import { getInstructions } from "./goals.ts";
import { currentUser } from "./users.ts";

// The in-app assistant: Claude, connected in-process to the same MCP tools the claude.ai
// connector uses, so it estimates, asks and logs exactly as it does in the Claude apps.
// Each user message is routed to Haiku (plain logging) or Sonnet (photos, questions, judgment);
// see route.ts.

const TOOLS_THAT_WRITE = /^(log|update|delete)_/;

/** Stop starting new model calls after this long, so a request stays well inside Netlify's 60s limit. */
const DEADLINE_MS = 38_000;
const MAX_STEPS = 8;

/** Per-model request settings. Only Sonnet has a server-side fallback on refusals (Haiku has none). */
const MODELS: Record<ChatModel, { effort: "low" | "medium"; fallback: boolean }> = {
  [HAIKU]: { effort: "low", fallback: false },
  [SONNET]: { effort: "medium", fallback: true },
};

/** USD per million tokens, for the cost log. Cache writes are 1.25x input, reads 0.1x (0.05x on Sonnet 5.5). */
const PRICES: Record<ChatModel, { input: number; output: number; cacheRead: number }> = {
  [HAIKU]: { input: 0.1, output: 0.5, cacheRead: 0.01 },
  [SONNET]: { input: 2, output: 10, cacheRead: 0.1 },
};
const WEB_SEARCH_USD = 0.01; // $10 per 1,000 searches

const SYSTEM = `${INSTRUCTIONS}

You are the assistant built into the user's meal tracker app, which they mostly use on their phone
while out. They type here or attach photos of food, nutrition labels, menus or workout screens. Use
the tools to log things and look things up.

For every food, estimate fiber as well as calories, protein, carbs and fat, and include it in
log_meal. If you have a web search tool, use it to look up the real nutrition facts for a specific
restaurant menu item or branded/packaged product when you don't know them well; skip it for
generic foods.

Keep replies short and friendly: a few lines that fit a phone screen. Plain text, with **bold** and
short "- " bullet lists only when they help. After logging, confirm what you logged, its totals, and
what's left today and this week in one or two lines rather than repeating every number.`;

export type ChatResult = {
  /** Messages to append to the conversation, in order (assistant turns and tool results). */
  messages: Anthropic.Beta.BetaMessageParam[];
  /** False when the turn isn't finished yet; the app should call again to continue it. */
  done: boolean;
  /** True when a tool changed data, so the app should reload. */
  changed: boolean;
  /** Which model handled the message. */
  model: ChatModel;
  /** Whether web search was offered. */
  webSearch: boolean;
};

/** Claude declined the request; nothing from this turn should be kept. */
export class RefusalError extends Error {}

let anthropic: Anthropic | undefined;

async function connectTools(webSearch: boolean) {
  const server = createServer();
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "meal-tracker-app", version: "1.0.0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  const defs: Anthropic.Beta.BetaToolUnion[] = tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
  }));
  if (webSearch) defs.push({ type: "web_search_20260209", name: "web_search", max_uses: 3 });
  return { client, server, defs };
}

function resultText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  return content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n") || "(no output)";
}

/**
 * The newest user message with something new in it (text or photos), skipping turns that only
 * carry tool results, so a turn that spans several requests stays on one model.
 */
function latestUserMessage(history: Anthropic.Beta.BetaMessageParam[]): Anthropic.Beta.BetaMessageParam | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "user" && (typeof m.content === "string" || !m.content.every((b) => b.type === "tool_result"))) return m;
  }
  return undefined;
}

function latestUserInput(history: Anthropic.Beta.BetaMessageParam[]) {
  const m = latestUserMessage(history);
  if (!m) return { text: "", hasImage: false };
  const blocks = typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content;
  return {
    text: blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n"),
    hasImage: blocks.some((b) => b.type === "image" || b.type === "document"),
  };
}

function logUsage(model: ChatModel, webSearch: boolean, response: Anthropic.Beta.BetaMessage) {
  const u = response.usage;
  const p = PRICES[model];
  const searches = u.server_tool_use?.web_search_requests ?? 0;
  const cost =
    ((u.input_tokens ?? 0) * p.input +
      (u.cache_creation_input_tokens ?? 0) * p.input * 1.25 +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      (u.output_tokens ?? 0) * p.output) /
      1e6 +
    searches * WEB_SEARCH_USD;
  console.log(
    JSON.stringify({
      event: "chat_usage",
      user: currentUser()?.id || "user1",
      model,
      web_search_offered: webSearch,
      served_by: response.model,
      stop_reason: response.stop_reason,
      input_tokens: u.input_tokens,
      cache_write_tokens: u.cache_creation_input_tokens,
      cache_read_tokens: u.cache_read_input_tokens,
      output_tokens: u.output_tokens,
      web_searches: searches,
      est_cost_usd: Number(cost.toFixed(5)),
    }),
  );
}

export async function chat(history: Anthropic.Beta.BetaMessageParam[]): Promise<ChatResult> {
  anthropic ??= new Anthropic();
  const started = Date.now();
  const { model, webSearch } = pickModel(latestUserInput(history));
  const settings = MODELS[model];
  const { client, server, defs } = await connectTools(webSearch);
  const now = nowLocal();
  const weekday = new Date(`${now.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const userInstructions = (await getInstructions()).trim();

  // The top-level system prompt and tools must stay byte-identical for the whole conversation:
  // each thinking block is bound to them, and the API rejects replayed blocks if they change.
  // So the parts that change (the time, today's totals) go in a role "system" message appended
  // after each new user message. The app keeps it in the history, which stays append-only.
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  if (history.at(-1) === latestUserMessage(history)) {
    out.push({
      role: "system",
      content: `Right now it is ${weekday} ${now.date}, ${now.time} (${TIMEZONE}).\n\nToday so far:\n${await progress(now.date)}`,
    });
  }
  let changed = false;

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      if (step > 0 && Date.now() - started > DEADLINE_MS) return { messages: out, done: false, changed, model, webSearch };

      const response = await anthropic.beta.messages.create({
        model,
        max_tokens: 16000,
        betas: [
          "thinking-binding-controls-2026-08-01",
          ...(settings.fallback ? ["server-side-fallback-2026-07-01"] : []),
        ],
        ...(settings.fallback && { fallbacks: "default" as const }),
        // Safety net: if a replayed thinking block doesn't match (an older chat, edited
        // instructions), drop it instead of failing the request.
        thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
        output_config: { effort: settings.effort },
        system: [
          // The breakpoint here caches the tools and this prompt together; both are identical on every request.
          { type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } },
          // The user's own instructions (Goals page). Stays the same through a chat unless they edit it.
          ...(userInstructions
            ? [{ type: "text" as const, text: `THE USER'S OWN INSTRUCTIONS (follow these; they override the defaults above):\n${userInstructions}` }]
            : []),
        ],
        tools: defs,
        messages: [...history, ...out],
      });
      logUsage(model, webSearch, response);

      if (response.stop_reason === "refusal") throw new RefusalError("refused");
      out.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });

      if (response.stop_reason === "pause_turn") continue;
      if (response.stop_reason !== "tool_use") return { messages: out, done: true, changed, model, webSearch };

      const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      const results = await Promise.all(
        calls.map(async (call): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          try {
            const result = await client.callTool({ name: call.name, arguments: call.input as Record<string, unknown> });
            if (!result.isError && TOOLS_THAT_WRITE.test(call.name)) changed = true;
            return { type: "tool_result", tool_use_id: call.id, content: resultText(result), is_error: !!result.isError };
          } catch (err) {
            return { type: "tool_result", tool_use_id: call.id, content: `Error: ${(err as Error).message}`, is_error: true };
          }
        }),
      );
      // All results for one assistant turn go back in a single user message.
      out.push({ role: "user", content: results });
    }
    return { messages: out, done: false, changed, model, webSearch };
  } finally {
    await client.close();
    await server.close();
  }
}
