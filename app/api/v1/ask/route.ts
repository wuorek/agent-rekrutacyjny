import { askAgent, questionSchema } from "@/lib/agent";
import { requireBearer } from "@/lib/auth";
import { bearerRoute, body } from "@/lib/http";
import { requestIpHash } from "@/lib/log";

// REST clients authenticate with Bearer. Cross-origin browser access is intentionally disabled.
export const POST = bearerRoute("api.ask", async request => {
  const token = requireBearer(request, "api");
  const input = questionSchema.parse(await body(request));
  return Response.json(await askAgent({ ...input, tokenId: token.id, channel: "api", ipHash: requestIpHash(request) }));
});
