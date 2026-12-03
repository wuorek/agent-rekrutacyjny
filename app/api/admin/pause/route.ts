import { z } from "zod";
import { requireAdmin, setLlmPaused } from "@/lib/admin";
import { body, route } from "@/lib/http";

export const POST = route("admin.pause", async request => {
  requireAdmin(request);
  const { paused } = z.object({ paused: z.boolean() }).parse(await body(request));
  setLlmPaused(paused);
  return Response.json({ paused });
});
