import { z } from "zod";
import { requireOrigin } from "@/lib/admin";
import { authenticate, signSession, verifyToken } from "@/lib/auth";
import { sessionCookie } from "@/lib/cookies";
import { body, route } from "@/lib/http";
import { requestIpHash } from "@/lib/log";

export const POST = route("chat.login", async request => {
  requireOrigin(request);
  const { token } = z.object({ token: z.string().max(512) }).parse(await body(request));
  const valid = authenticate("access", requestIpHash(request), () => verifyToken(token, "chat"));
  const now = Date.now();
  const expires = Math.min(valid.expiresAt ?? Infinity, now + 7 * 86_400_000);
  const cookie = sessionCookie("bp_chat", signSession(`chat:${valid.id}`, expires), (expires - now) / 1000);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
});
