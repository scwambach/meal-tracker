import type { Config } from "@netlify/functions";
import { ACTIVITY, PACE, ProfileSchema, computeTargets, getProfile, saveProfile } from "../lib/goals.ts";
import { json, readBody, signedIn } from "../lib/http.ts";

export default signedIn(async (req: Request) => {
  if (req.method === "GET") {
    const profile = await getProfile();
    return json({ profile, targets: profile ? computeTargets(profile) : null, options: { activity: ACTIVITY, pace: PACE } });
  }

  if (req.method === "PUT") {
    const parsed = ProfileSchema.safeParse(await readBody(req));
    if (!parsed.success) return json({ error: parsed.error.issues }, 400);
    await saveProfile(parsed.data);
    return json({ profile: parsed.data, targets: computeTargets(parsed.data) });
  }

  return json({ error: "method not allowed" }, 405);
});

export const config: Config = { path: "/api/profile" };
