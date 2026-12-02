import type { Config } from "@netlify/functions";
import { z } from "zod";
import {
  ACTIVITY,
  MAX_INSTRUCTIONS,
  PACE,
  ProfileSchema,
  computeTargets,
  getInstructions,
  getProfile,
  saveInstructions,
  saveProfile,
} from "../lib/goals.ts";
import { json, readBody, signedIn } from "../lib/http.ts";

const InstructionsSchema = z.object({ instructions: z.string().max(MAX_INSTRUCTIONS) });

// GET/PUT /api/profile: goals. PUT /api/profile/instructions: the user's own instructions for Claude.
export default signedIn(async (req: Request) => {
  const isInstructions = new URL(req.url).pathname.endsWith("/instructions");

  if (req.method === "GET" && !isInstructions) {
    const [profile, instructions] = await Promise.all([getProfile(), getInstructions()]);
    return json({
      profile,
      targets: profile ? computeTargets(profile) : null,
      options: { activity: ACTIVITY, pace: PACE },
      instructions,
    });
  }

  if (req.method === "PUT" && isInstructions) {
    const parsed = InstructionsSchema.safeParse(await readBody(req));
    if (!parsed.success) return json({ error: parsed.error.issues }, 400);
    await saveInstructions(parsed.data.instructions);
    return json({ instructions: await getInstructions() });
  }

  if (req.method === "PUT" && !isInstructions) {
    const parsed = ProfileSchema.safeParse(await readBody(req));
    if (!parsed.success) return json({ error: parsed.error.issues }, 400);
    await saveProfile(parsed.data);
    return json({ profile: parsed.data, targets: computeTargets(parsed.data) });
  }

  return json({ error: "method not allowed" }, 405);
});

export const config: Config = { path: ["/api/profile", "/api/profile/instructions"] };
