import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

const greetInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name must not be empty.")
    .max(100, "Name must be 100 characters or fewer.")
    .describe("The name of the person to greet."),
});

const greetOutputSchema = z.object({
  greeting: z.string(),
  name: z.string(),
});

const getTimeInputSchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(1, "Timezone must not be empty when provided.")
    .max(100, "Timezone must be 100 characters or fewer.")
    .optional()
    .describe(
      "Optional IANA timezone name (for example 'Asia/Karachi', 'UTC', or 'America/New_York'). Defaults to 'UTC'.",
    ),
});

const getTimeOutputSchema = z.object({
  timezone: z.string(),
  iso: z.string(),
  formatted: z.string(),
});

// Factory called once per incoming MCP request so no server or request state
// is ever shared between concurrent callers in the same Worker isolate.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "1.0.0",
  });

  server.registerTool(
    "greet",
    {
      title: "Greet a person",
      description:
        "Return a friendly greeting for the given name. Use this when the user asks to greet someone or say hello. Do not use this for date or time questions.",
      inputSchema: greetInputSchema,
      outputSchema: greetOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom's MCP server.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting, name },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get current time",
      description:
        "Return the current date and time, optionally formatted in an IANA timezone (for example 'Asia/Karachi', 'UTC', or 'America/New_York'). Use this whenever the user asks what time or date it is.",
      inputSchema: getTimeInputSchema,
      outputSchema: getTimeOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";
      const now = new Date();

      let formatter: Intl.DateTimeFormat;
      try {
        formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "long",
        });
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Invalid IANA timezone "${tz}". Please pass a valid IANA timezone such as "UTC", "Asia/Karachi", or "America/New_York".`,
            },
          ],
        };
      }

      const iso = now.toISOString();
      const formatted = formatter.format(now);
      return {
        content: [
          {
            type: "text",
            text: `Current time in ${tz}: ${formatted} (${iso})`,
          },
        ],
        structuredContent: { timezone: tz, iso, formatted },
      };
    },
  );

  return server;
}

// Create the stateless handler once at module scope. It holds no request data;
// it calls createServer() for every request and defaults to serving /mcp.
const mcpHandler = createMcpHandler(createServer);

export default {
  fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    return mcpHandler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
