import { z } from "zod";
import { chatSessionCookie, redeemInvite, verifyToken } from "@/lib/auth";
import { config } from "@/lib/config";
import { body, route } from "@/lib/http";
import { requestIpHash } from "@/lib/log";

const credentials = z.object({ id: z.uuid(), password: z.string().max(1024) });

export const POST = route("invite.redeem", async request => {
  const { id, password } = credentials.parse(await body(request));
  const credential = redeemInvite(id, password, requestIpHash(request));
  // A browser redeeming the link on this site is signed in to the chat at once, so the one-time code cannot be lost.
  const sameOrigin = request.headers.get("origin") === new URL(config().PUBLIC_BASE_URL).origin;
  const chatToken = sameOrigin ? verifyToken(credential.token, "chat") : null;
  const headers = chatToken ? { "Set-Cookie": chatSessionCookie(chatToken) } : undefined;
  return Response.json({ ...credential, chat: chatToken !== null }, { headers });
});
