import type { Config, Context } from "@netlify/functions";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { json, mcpUser } from "../lib/http.ts";
import { withUser } from "../lib/users.ts";
import { getInstructions } from "../lib/goals.ts";
import { createServer } from "../lib/mcp.ts";

// A client proves who it is either with an "Authorization: Bearer" header on /mcp, or by putting
// their MCP token in the path (/mcp/<token>) for clients like the Claude apps whose custom
// connectors can only be given a URL. Each user has their own token, and the tools only see
// that user's data.
export default async (req: Request, context: Context) => {
  // Some Netlify CLI versions don't populate params locally, so fall back to the path itself.
  const user = mcpUser(req, context.params?.token ?? new URL(req.url).pathname.split("/")[2]);
  if (!user) return json({ error: "unauthorized" }, 401);
  // Stateless server: no SSE stream or session to GET/DELETE.
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });

  const server = createServer(await withUser(user, getInstructions));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await withUser(user, () => transport.handleRequest(req));
  } catch (err) {
    console.error(err);
    return json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null }, 500);
  } finally {
    await server.close();
  }
};

export const config: Config = { path: ["/mcp", "/mcp/:token"] };
