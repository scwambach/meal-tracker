// Weekly calorie budget math, shared by the web app and the MCP function (netlify/lib/mcp.ts).

/** Share of workout burn that is added back to the weekly allotment. Burn estimates run high, so keep it small. */
export const EAT_BACK = 0.25;

/**
 * The week's allotment once workouts are counted, and the day's adjusted budget: what's left of
 * the allotment spread over the rest of the week (the day itself included).
 *
 * Days before the person started tracking (their first logged meal, workout or weigh-in) don't
 * count toward the week, so starting midweek doesn't bank the untracked days as unspent calories.
 *
 * @param {{ weekly: number, daily: number, burned: number, eatenBefore: number, daysLeft: number, untracked?: number }} week
 *   weekly/daily: the goal's weekly and daily calories; burned: calories burned in the week up to and
 *   including the day; eatenBefore: calories eaten earlier in the week; daysLeft: days from the day to
 *   the week's end, inclusive; untracked: days of the week, before the day, from before tracking started.
 */
export function weekBudget({ weekly, daily, burned, eatenBefore, daysLeft, untracked = 0 }) {
  const earned = Math.round(burned * EAT_BACK);
  const goal = weekly - daily * untracked + earned;
  const adjusted = Math.max(0, (goal - eatenBefore) / daysLeft);
  return { earned, goal, adjusted };
}

/** The earliest of the given YYYY-MM-DD dates, or undefined when there are none. */
export const firstDate = (...dates) => dates.filter(Boolean).sort()[0];
