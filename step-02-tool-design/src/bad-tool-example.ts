// DELIBERATELY BAD TOOL EXAMPLE — NOT registered on the live server!
// Compare this against src/index.ts and see tool-design-comparison.md.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export function registerBadTool(server: McpServer): void {
  server.registerTool(
    "manage_item",
    {
      // Problem 1: vague name ("manage_item") matches neither "note" nor any user action.
      // Problem 2: missing description — the model has to guess what it does and when to call it.
      description: "",
      // Problem 3: loose schema — free-text action, optional untyped payload, no length limits or enums.
      inputSchema: z.object({
        action: z.string().optional(),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
      // Problem 4: no outputSchema and no annotations (a delete looks the same as a read!).
    },
    async ({ action }) => {
      // Problem 5: throws an opaque exception instead of returning a recoverable error.
      if (!action) {
        throw new Error("ERR_BAD_REQ");
      }
      // Problem 6: returns raw stringified JSON with no readable summary or structuredContent.
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: true, action }) }],
      };
    },
  );
}
