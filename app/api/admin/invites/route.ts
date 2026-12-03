import { requireAdmin } from "@/lib/admin";
import { createInvite, inviteSchema } from "@/lib/auth";
import { body, route } from "@/lib/http";

export const POST = route("admin.invite", async request => {
  requireAdmin(request);
  const invite = createInvite(inviteSchema.parse(await body(request)));
  return Response.json(invite, { status: 201 });
});
