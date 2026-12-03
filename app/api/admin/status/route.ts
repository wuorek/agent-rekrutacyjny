import { adminOverview, requireAdmin } from "@/lib/admin";
import { route } from "@/lib/http";

export const GET = route("admin.status", request => {
  requireAdmin(request);
  return Response.json(adminOverview());
});
