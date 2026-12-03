import { a2aResponse } from "@/lib/a2a";
import { requireBearer } from "@/lib/auth";
import { bearerRoute } from "@/lib/http";

export const POST = bearerRoute("a2a", request => a2aResponse(request, requireBearer(request, "a2a")));
