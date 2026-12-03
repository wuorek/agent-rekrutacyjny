import { requireBearer } from "@/lib/auth";
import { language, profileFacts } from "@/lib/facts";
import { bearerRoute } from "@/lib/http";

export const GET = bearerRoute("api.profile", request => {
  requireBearer(request, "api");
  const lang = language.parse(new URL(request.url).searchParams.get("lang") ?? "pl");
  return Response.json({ facts: profileFacts(lang) });
});
