import { timingSafeEqual } from "node:crypto";
import { type User, users, withUser } from "./users.ts";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function readBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

export function matches(given: string, expected: string | undefined): boolean {
  if (!expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const bearer = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";

/**
 * The user a request's bearer token belongs to: their site passcode (the website) or, for the
 * first user, MEAL_API_TOKEN (scripts and the standalone MCP server). Undefined if none match.
 */
export function requestUser(req: Request): User | undefined {
  const given = bearer(req);
  if (!given) return undefined;
  return users().find((u) => matches(given, u.passcode) || matches(given, u.apiToken));
}

/** The user whose MCP token is `token` (from the /mcp/<token> path) or the bearer header. */
export function mcpUser(req: Request, token: string | undefined): User | undefined {
  const given = token ?? bearer(req);
  if (!given) return undefined;
  return users().find((u) => matches(given, u.mcpToken));
}

/** Wrap a handler so it only runs for a known user, with storage scoped to them. */
export function signedIn<A extends unknown[]>(handler: (req: Request, ...rest: A) => Promise<Response>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    const user = requestUser(req);
    if (!user) return json({ error: "unauthorized" }, 401);
    return withUser(user, () => handler(req, ...rest));
  };
}
