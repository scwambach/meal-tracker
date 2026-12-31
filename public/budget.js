// Weekly calorie budget math, shared by the web app and the MCP function (netlify/lib/mcp.ts).

/**
 * Share of workout burn that is added back to the weekly allotment. Burn estimates run high, so keep it
 * small. People with full_eat_back in their targets get all of it instead; see eatBackShare.
 */
export const EAT_BACK = 0.25;

/** The share (0–1) of workout burn this person gets back, per their targets. */
export const eatBackShare = (targets) => (targets?.full_eat_back ? 1 : EAT_BACK);

/**
 * The calorie goal for one day. With full_eat_back, what was burned that day is added to it;
 * for everyone else workouts only count toward the week, so it's always the daily goal.
 */
export const dayGoal = (targets, burnedThatDay) =>
  targets.daily_calories + (targets.full_eat_back ? Math.round(burnedThatDay) : 0);

/**
 * The week's allotment once workouts are counted, and the day's adjusted budget: what's left of
 * the allotment spread over the rest of the week (the day itself included).
 *
 * Days before the person started tracking (their first logged meal, workout or weigh-in) don't
 * count toward the week, so starting midweek doesn't bank the untracked days as unspent calories.
 *
 * @param {{ weekly: number, daily: number, burned: number, eatenBefore: number, daysLeft: number, untracked?: number, bankShare?: number, eatBack?: number }} week
 *   weekly/daily: the goal's weekly and daily calories; burned: calories burned in the week up to and
 *   including the day; eatenBefore: calories eaten earlier in the week; daysLeft: days from the day to
 *   the week's end, inclusive; untracked: days of the week, before the day, from before tracking started;
 *   bankShare: share (0–1) of banked calories (the spread budget above the daily goal) to allot. Going over
 *   the goal earlier in the week still counts in full; eatBack: share (0–1) of the burn added to the week.
 */
export function weekBudget({ weekly, daily, burned, eatenBefore, daysLeft, untracked = 0, bankShare = 1, eatBack = EAT_BACK }) {
  const earned = Math.round(burned * eatBack);
  const goal = weekly - daily * untracked + earned;
  const spread = (goal - eatenBefore) / daysLeft;
  const banked = spread - daily;
  const adjusted = Math.max(0, daily + (banked > 0 ? banked * bankShare : banked));
  return { earned, goal, adjusted };
}

/** The share of banked calories allotted on `date`, per the targets' bank_share and bank_share_from. */
export const bankShareOn = (targets, date) =>
  targets?.bank_share_from && date < targets.bank_share_from ? 1 : targets?.bank_share ?? 1;

/** The earliest of the given YYYY-MM-DD dates, or undefined when there are none. */
export const firstDate = (...dates) => dates.filter(Boolean).sort()[0];
