import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { requireBearer } from "@/lib/auth";
import { bearerRoute, route } from "@/lib/http";
import { requestIpHash } from "@/lib/log";
import { createMcpServer } from "@/lib/mcp";

// Stateless Streamable HTTP: every request gets its own server and transport, and no session is kept.
export const POST = bearerRoute("mcp", async request => {
  const token = requireBearer(request, "mcp");
  const server = createMcpServer(token, requestIpHash(request));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 64 * 1024,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
});

const methodNotAllowed = route("mcp", () => Response.json(
  { error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } },
  { status: 405, headers: { Allow: "POST" } },
));

export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
