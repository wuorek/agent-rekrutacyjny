import { requireBearer } from "@/lib/auth";
import { bearerRoute } from "@/lib/http";
import { remainingRequests } from "@/lib/limits";

export const GET = bearerRoute("api.usage", request => {
  const token = requireBearer(request, "api");
  return Response.json({ remaining: remainingRequests(token), limit: token.dailyRequestLimit });
});
