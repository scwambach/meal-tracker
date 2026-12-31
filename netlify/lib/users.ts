import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The people who use the site. Each has their own passcode (for the website) and MCP token
 * (for their Claude connector), and their own copy of every Blobs store.
 *
 * The first user keeps the original store names ("meals", "settings", ...), so their existing
 * data stays where it is. The second user's stores get a suffix ("meals-user2", ...).
 */
export type User = {
  id: string;
  passcode?: string;
  mcpToken?: string;
  apiToken?: string;
  /** A line about how this person eats, given to the in-app assistant (e.g. "Leans plant-based."). */
  dietNote?: string;
  /** Share (0–1) of banked calories added to the day's adjusted budget. Defaults to all of them. */
  bankShare?: number;
  /** First day (YYYY-MM-DD) bankShare applies; before it, all banked calories count. */
  bankShareFrom?: string;
  /**
   * Get back everything burned in a workout, added to that day's goal and to the week, and skip the
   * adjusted budget. Without it, 25% of the burn is added to the week only.
   */
  fullEatBack?: boolean;
};

export function users(): User[] {
  const env = process.env;
  return [
    {
      id: "",
      passcode: env.SITE_PASSCODE,
      mcpToken: env.MCP_AUTH_TOKEN,
      apiToken: env.MEAL_API_TOKEN,
      dietNote: env.DIET_NOTE ?? "Leans plant-based.",
      bankShare: 0.5,
      bankShareFrom: "2026-12-13",
    },
    {
      id: "user2",
      passcode: env.USER2_PASSCODE,
      mcpToken: env.USER2_MCP_TOKEN,
      dietNote: env.USER2_DIET_NOTE,
      fullEatBack: true,
    },
  ];
}

const current = new AsyncLocalStorage<User>();

/** Run `fn` with every storage call inside it reading and writing `user`'s data. */
export const withUser = <T>(user: User, fn: () => T): T => current.run(user, fn);

/** Whoever the current request is for, or undefined outside withUser. */
export const currentUser = (): User | undefined => current.getStore();

/** The Blobs store name for `base` belonging to the current user. Throws outside withUser. */
export function storeName(base: string): string {
  const user = current.getStore();
  if (!user) throw new Error("storage used without a signed-in user");
  return user.id ? `${base}-${user.id}` : base;
}
