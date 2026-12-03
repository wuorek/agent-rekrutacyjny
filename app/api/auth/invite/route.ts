import { z } from "zod";
import { redeemInvite } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { requestIpHash } from "@/lib/log";

const credentials = z.object({ id: z.uuid(), password: z.string().max(1024) });

export const POST = route("invite.redeem", async request => {
  const { id, password } = credentials.parse(await body(request));
  return Response.json(redeemInvite(id, password, requestIpHash(request)));
});
