import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** Models the saved gateway offers, read on the daemon host so a phone can list them too. */
export const listGatewayModels = defineRpc({
  name: "gateway.models",
  input: z.object({}),
  output: z.object({
    models: z.array(z.object({ id: z.string(), label: z.string() })),
    error: z.string().nullable(),
  }),
});
