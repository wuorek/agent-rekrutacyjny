import { requireChat } from "@/lib/auth";
import { route } from "@/lib/http";
import { remainingRequests } from "@/lib/limits";

export const GET = route("chat.usage", request => {
  const token = requireChat(request);
  return Response.json({ remaining: remainingRequests(token) });
});
