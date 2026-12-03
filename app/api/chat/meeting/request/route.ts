import { requireOrigin } from "@/lib/admin";
import { requireChat } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { idempotencyKeySchema, meetingSchema, requestMeeting } from "@/lib/meetings";

const chatMeetingSchema = meetingSchema.extend({ idempotencyKey: idempotencyKeySchema.optional() });

export const POST = route("chat.meeting.request", async request => {
  const token = requireChat(request);
  requireOrigin(request);
  const { idempotencyKey, ...input } = chatMeetingSchema.parse(await body(request));
  const { meeting, created } = await requestMeeting(token, input, idempotencyKey);
  return Response.json(meeting, { status: created ? 201 : 200 });
});
