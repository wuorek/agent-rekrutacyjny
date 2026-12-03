import { route } from "@/lib/http";
import { openApiDocument } from "@/lib/openapi";

export const GET = route("openapi", () => Response.json(openApiDocument()));
