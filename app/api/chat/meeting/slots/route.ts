import { requireChat } from "@/lib/auth";
import { listSlots } from "@/lib/calendar";
import { route } from "@/lib/http";

export const GET = route("chat.meeting.slots", async request => {
  requireChat(request);
  return Response.json(await listSlots());
});
