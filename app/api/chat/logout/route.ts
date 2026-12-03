import { requireOrigin } from "@/lib/admin";
import { requireChat } from "@/lib/auth";
import { sessionCookie } from "@/lib/cookies";
import { route } from "@/lib/http";

export const POST = route("chat.logout", request => {
  requireChat(request);
  requireOrigin(request);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie("bp_chat", "", 0) } });
});
