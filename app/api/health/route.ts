import { route } from "@/lib/http";

export const GET = route("health", () => Response.json({ status: "ok" }));
