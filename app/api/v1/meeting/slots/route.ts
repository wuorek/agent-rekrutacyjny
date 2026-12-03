import { requireBearer } from "@/lib/auth";
import { listSlots } from "@/lib/calendar";
import { bearerRoute } from "@/lib/http";

export const GET = bearerRoute("api.meeting.slots", async request => {
  requireBearer(request, "api");
  return Response.json(await listSlots());
});
