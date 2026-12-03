import { requireBearer } from "@/lib/auth";
import { bearerRoute, body } from "@/lib/http";
import { idempotencyKeyFrom, meetingSchema, requestMeeting } from "@/lib/meetings";

export const POST = bearerRoute("api.meeting.request", async request => {
  const token = requireBearer(request, "api");
  const key = idempotencyKeyFrom(request);
  const input = meetingSchema.parse(await body(request));
  const { meeting, created } = await requestMeeting(token, input, key);
  return Response.json(meeting, { status: created ? 201 : 200 });
});
