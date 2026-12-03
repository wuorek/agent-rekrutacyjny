import { agentCard } from "@/lib/a2a";
import { route } from "@/lib/http";

// Public discovery document. It contains no secrets, only how to authenticate.
export const GET = route("a2a.card", () => Response.json(agentCard()));
