import { config } from "@/lib/config";
import { db } from "@/lib/db";
import { getFacts } from "@/lib/facts";
import { route } from "@/lib/http";

export const GET = route("ready", () => {
  try {
    config();
    db().prepare("SELECT 1").get();
    getFacts();
    return Response.json({ status: "ready" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
});
