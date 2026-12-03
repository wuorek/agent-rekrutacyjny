import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { revokeToken } from "@/lib/auth";
import { body, route } from "@/lib/http";

export const POST = route("admin.revoke", async request => {
  requireAdmin(request);
  const { id } = z.object({ id: z.string().regex(/^[a-f0-9]{32}$/) }).parse(await body(request));
  revokeToken(id);
  return Response.json({ ok: true });
});
