import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse<T = unknown> {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string };
}

interface ToolListResult {
  tools: Array<{
    name: string;
    description?: string;
    inputSchema?: unknown;
    outputSchema?: unknown;
  }>;
}

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

async function mcpPost<T>(
  id: number,
  method: string,
  params?: Record<string, unknown>,
): Promise<JsonRpcResponse<T>> {
  const response = await exports.default.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        ...(params ? { params } : {}),
      }),
    }),
  );

  expect(response.status).toBe(200);

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await response.json()) as JsonRpcResponse<T>;
  }

  // Streamable HTTP may return SSE (`data: {...}\n\n`).
  const body = await response.text();
  const dataLine = body
    .split("\n")
    .find((line) => line.startsWith("data:"));
  if (!dataLine) {
    throw new Error(`Expected JSON or SSE data line, got: ${body}`);
  }
  return JSON.parse(dataLine.slice(5).trim()) as JsonRpcResponse<T>;
}

describe("learn-mcp-step-01 stateless MCP server", () => {
  it("returns 404 for routes other than /mcp", async () => {
    const response = await exports.default.fetch(
      new Request("http://localhost/"),
    );
    expect(response.status).toBe(404);
  });

  it("lists both greet and get_time tools", async () => {
    const reply = await mcpPost<ToolListResult>(1, "tools/list");
    expect(reply.error).toBeUndefined();

    const names = reply.result?.tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["get_time", "greet"]);
  });

  it("handles 20 concurrent greet calls without mixing names", async () => {
    const names = Array.from(
      { length: 20 },
      (_, index) => `Caller-${String(index + 1).padStart(2, "0")}`,
    );

    const replies = await Promise.all(
      names.map((name, index) =>
        mcpPost<ToolCallResult>(index + 1, "tools/call", {
          name: "greet",
          arguments: { name },
        }),
      ),
    );

    replies.forEach((reply, index) => {
      const expectedName = names[index];
      expect(reply.error).toBeUndefined();
      expect(reply.id).toBe(index + 1);
      expect(reply.result?.isError).toBeFalsy();

      const text = reply.result?.content[0]?.text ?? "";
      expect(text).toContain(expectedName);
      expect(reply.result?.structuredContent).toEqual({
        name: expectedName,
        greeting: text,
      });

      // Ensure no other caller's name leaked into this response.
      for (const otherName of names) {
        if (otherName !== expectedName) {
          expect(text).not.toContain(otherName);
        }
      }
    });
  });

  it("returns UTC time by default and supports valid IANA timezones", async () => {
    const utcReply = await mcpPost<ToolCallResult>(1, "tools/call", {
      name: "get_time",
      arguments: {},
    });
    expect(utcReply.result?.isError).toBeFalsy();
    expect(utcReply.result?.structuredContent?.timezone).toBe("UTC");
    expect(typeof utcReply.result?.structuredContent?.iso).toBe("string");

    const karachiReply = await mcpPost<ToolCallResult>(2, "tools/call", {
      name: "get_time",
      arguments: { timezone: "Asia/Karachi" },
    });
    expect(karachiReply.result?.isError).toBeFalsy();
    expect(karachiReply.result?.structuredContent?.timezone).toBe(
      "Asia/Karachi",
    );
    expect(karachiReply.result?.content[0]?.text).toContain("Asia/Karachi");
  });

  it("returns a recoverable error for an invalid timezone", async () => {
    const reply = await mcpPost<ToolCallResult>(1, "tools/call", {
      name: "get_time",
      arguments: { timezone: "Not/A_Real_Zone" },
    });
    expect(reply.error).toBeUndefined();
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.content[0]?.text).toContain("Invalid IANA timezone");
  });
});
