import { z } from "zod";
import { adminLogin } from "@/lib/admin";
import { signSession } from "@/lib/auth";
import { sessionCookie } from "@/lib/cookies";
import { body, route } from "@/lib/http";

const credentials = z.object({ password: z.string().min(1).max(1024) });

export const POST = route("admin.login", async request => {
  const { password } = credentials.parse(await body(request));
  adminLogin(request, password);
  const seconds = 8 * 60 * 60;
  const session = signSession("admin", Date.now() + seconds * 1000);
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie("bp_admin", session, seconds) } });
});
