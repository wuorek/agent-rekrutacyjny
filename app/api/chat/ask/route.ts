import { requireOrigin } from "@/lib/admin";
import { askAgent, questionSchema } from "@/lib/agent";
import { requireChat } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { remainingRequests } from "@/lib/limits";
import { requestIpHash } from "@/lib/log";

export const POST = route("chat.ask", async request => {
  const token = requireChat(request);
  requireOrigin(request);
  const input = questionSchema.parse(await body(request));
  const answer = await askAgent({ ...input, tokenId: token.id, channel: "chat", ipHash: requestIpHash(request) });
  return Response.json({ ...answer, remaining: remainingRequests(token) });
});
