import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { body, route } from "@/lib/http";
import { decideMeeting } from "@/lib/meetings";

const decisionSchema = z.object({ action: z.enum(["confirm", "reject"]) });
const idSchema = z.string().regex(/^[a-f0-9]{32}$/);

export const POST = route("admin.meetings", async (request, context: { params: Promise<{ id: string }> }) => {
  requireAdmin(request);
  const id = idSchema.parse((await context.params).id);
  const { action } = decisionSchema.parse(await body(request));
  return Response.json({ ok: true, ...await decideMeeting(id, action) });
});
