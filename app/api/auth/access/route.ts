import { z } from "zod";
import { requireOrigin } from "@/lib/admin";
import { authenticate, chatSessionCookie, verifyToken } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { requestIpHash } from "@/lib/log";

export const POST = route("chat.login", async request => {
  requireOrigin(request);
  const { token } = z.object({ token: z.string().max(512) }).parse(await body(request));
  const valid = authenticate("access", requestIpHash(request), () => verifyToken(token, "chat"));
  return Response.json({ ok: true }, { headers: { "Set-Cookie": chatSessionCookie(valid) } });
});
