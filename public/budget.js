// Calorie budget math, shared by the web app and the MCP function (netlify/lib/mcp.ts).

/**
 * One day's calorie goal and its week's total, using the person's own rules (see netlify/lib/users.ts):
 * - eat_back: share (0-1) of a workout's burn added to that day's goal, and to the week.
 * - carry_overage: when they've eaten over their goals so far this week, take the overage off the
 *   remaining days in equal parts, so eating to each day's goal never ends the week over. Eating
 *   under never raises a later day's goal; it only offsets overage.
 *
 * Days before the person started tracking (their first logged meal, workout or weigh-in) don't
 * count toward the week, so starting midweek doesn't count the untracked days as unspent calories.
 *
 * @param {{ daily_calories: number, eat_back: number, carry_overage: boolean }} targets
 * @param {{ burnedToday: number, burnedBefore: number, eatenBefore: number, daysBefore: number, daysLeft: number }} week
 *   burnedToday: calories burned on the day; burnedBefore/eatenBefore: burned and eaten earlier in the
 *   week; daysBefore: tracked days of the week before the day; daysLeft: days to the week's end, inclusive.
 * @returns {{ dayGoal: number, dayEarned: number, makeup: number, weekGoal: number, weekEarned: number }}
 *   dayGoal = daily calories + dayEarned (from workouts) - makeup (for earlier overage).
 */
export function budgetFor(targets, { burnedToday, burnedBefore, eatenBefore, daysBefore, daysLeft }) {
  const daily = targets.daily_calories;
  const dayEarned = Math.round(burnedToday * targets.eat_back);
  const earnedBefore = Math.round(burnedBefore * targets.eat_back);
  const overage = Math.max(0, eatenBefore - (daily * daysBefore + earnedBefore));
  // An equal part for each day left, or more if the later days couldn't absorb the rest even at zero.
  const part = Math.max(Math.ceil(overage / daysLeft), overage - daily * (daysLeft - 1));
  const makeup = targets.carry_overage ? Math.min(daily + dayEarned, part) : 0;
  const weekEarned = earnedBefore + dayEarned;
  return {
    dayGoal: daily + dayEarned - makeup,
    dayEarned,
    makeup,
    weekGoal: daily * (daysBefore + daysLeft) + weekEarned,
    weekEarned,
  };
}

/** The earliest of the given YYYY-MM-DD dates, or undefined when there are none. */
export const firstDate = (...dates) => dates.filter(Boolean).sort()[0];
