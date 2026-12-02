// Picks which Claude model answers a chat message, and whether it gets web search. Cheap Haiku
// handles plain logging; Sonnet handles photos, questions and anything that needs judgment.
// Web search costs ~6,000 tokens per request just to offer, so it's only offered when a message
// names a restaurant or brand whose real nutrition facts are worth looking up.
// Edit the lists below to tune it.

export const HAIKU = "claude-haiku-5-5";
export const SONNET = "claude-sonnet-5-5";
export type ChatModel = typeof HAIKU | typeof SONNET;
export type Route = { model: ChatModel; webSearch: boolean };

/** Words that mean the message needs reasoning, not just logging. Sends it to Sonnet. */
const NEEDS_THINKING = [
  "how many", "how much", "what if", "should i", "should we", "can i", "could i", "which",
  "left", "remaining", "plan", "project", "projection", "predict", "forecast", "compare",
  "split", "spread", "average", "trend", "why", "explain", "recommend", "suggest", "advice",
];

/** Restaurants, brands and packaged-food words. Sends it to Sonnet with web search. */
const NEEDS_SEARCH = [
  // generic
  "restaurant", "menu", "order", "ordered", "takeout", "take-out", "delivery", "doordash",
  "ubereats", "drive thru", "drive-thru", "brand", "package", "packaged", "frozen", "box", "label",
  // restaurant chains
  "chipotle", "panera", "starbucks", "mcdonalds", "subway", "taco bell", "chick-fil-a", "wendys",
  "burger king", "sweetgreen", "cava", "qdoba", "olive garden", "cheesecake factory", "applebees",
  "chilis", "panda express", "five guys", "shake shack", "jimmy johns", "jersey mikes", "dunkin",
  "dominos", "pizza hut", "papa johns", "noodles & company", "potbelly", "first watch",
  "true food", "pf changs", "culvers", "in-n-out", "wingstop", "dutch bros", "tropical smoothie",
  // grocery and frozen brands
  "amys", "trader joes", "gardein", "morningstar", "beyond", "impossible", "evol", "healthy choice",
  "lean cuisine", "stouffers", "marie callenders", "kashi", "annies", "daiya", "tofurky",
  "field roast", "boca", "sweet earth", "birds eye", "green giant", "totinos", "digiorno",
  "red baron", "el monterey", "kevins", "real good", "caulipower", "quest", "clif", "kind bar",
  "rxbar", "chobani", "fage", "oikos", "silk", "oatly", "ben & jerrys", "halo top",
  "daves killer", "kirkland", "costco", "whole foods", "365", "aldi", "good & gather",
  "great value", "siete", "primal kitchen", "banza", "raos", "lightlife", "simple truth",
];

/** Lowercase, with apostrophes and periods dropped, so "Amy's" and "amys" match the same entry. */
const normalize = (s: string) => s.toLowerCase().replace(/['’.]/g, "");

const wordsPattern = (words: string[]) =>
  new RegExp(`(^|\\W)(${words.map((w) => normalize(w).replace(/[*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?=\\W|$)`);

const THINKING = wordsPattern(NEEDS_THINKING);
const SEARCH = wordsPattern(NEEDS_SEARCH);

/**
 * The model for one user message, and whether it gets web search.
 * - Names a restaurant, brand or packaged food: Sonnet with web search.
 * - Has a photo, a "?", or a NEEDS_THINKING word: Sonnet.
 * - Anything else: Haiku.
 */
export function pickModel(message: { text: string; hasImage: boolean }): Route {
  const text = normalize(message.text);
  if (SEARCH.test(text)) return { model: SONNET, webSearch: true };
  if (message.hasImage || text.includes("?") || THINKING.test(text)) return { model: SONNET, webSearch: false };
  return { model: HAIKU, webSearch: false };
}
