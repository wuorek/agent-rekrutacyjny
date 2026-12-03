import { requireAdmin } from "@/lib/admin";
import { sessionCookie } from "@/lib/cookies";
import { route } from "@/lib/http";

export const POST = route("admin.logout", request => {
  requireAdmin(request);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie("bp_admin", "", 0) } });
});
