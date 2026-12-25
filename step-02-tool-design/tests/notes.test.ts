import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse<T = unknown> {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string };
}

interface ToolDef {
  name: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

interface ToolListResult {
  tools: ToolDef[];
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

  const body = await response.text();
  const dataLine = body.split("\n").find((line) => line.startsWith("data:"));
  if (!dataLine) {
    throw new Error(`Expected JSON or SSE data line, got: ${body}`);
  }
  return JSON.parse(dataLine.slice(5).trim()) as JsonRpcResponse<T>;
}

describe("learn-mcp-step-02 notes MCP server", () => {
  it("returns 404 for routes other than /mcp", async () => {
    const response = await exports.default.fetch(
      new Request("http://localhost/"),
    );
    expect(response.status).toBe(404);
  });

  it("lists all four notes tools with correct annotations", async () => {
    const reply = await mcpPost<ToolListResult>(1, "tools/list");
    expect(reply.error).toBeUndefined();

    const tools = reply.result?.tools ?? [];
    expect(tools.map((t) => t.name).sort()).toEqual([
      "create_note",
      "delete_note",
      "get_note",
      "list_notes",
    ]);

    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.list_notes.annotations?.readOnlyHint).toBe(true);
    expect(byName.get_note.annotations?.readOnlyHint).toBe(true);
    expect(byName.create_note.annotations?.readOnlyHint).toBe(false);
    expect(byName.create_note.annotations?.destructiveHint).toBe(false);
    expect(byName.delete_note.annotations?.readOnlyHint).toBe(false);
    expect(byName.delete_note.annotations?.destructiveHint).toBe(true);
  });

  it("supports create, list (filter + paginate), get, and delete via Workers KV", async () => {
    const created1 = await mcpPost<ToolCallResult>(1, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Call Karachi Foods",
        body: "Called Ali at Karachi Foods; wants updated price list on Friday.",
        account: "Karachi Foods",
        tags: ["sales", "pricing"],
      },
    });
    expect(created1.result?.isError).toBeFalsy();
    const note1 = created1.result?.structuredContent?.note as { id: string };
    expect(note1.id).toBeTruthy();

    const created2 = await mcpPost<ToolCallResult>(2, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Support ticket follow-up",
        body: "Check delivery delay for Lahore Mart.",
        account: "Lahore Mart",
        tags: ["support"],
      },
    });
    const note2 = created2.result?.structuredContent?.note as { id: string };

    // Filter by tag
    const filtered = await mcpPost<ToolCallResult>(3, "tools/call", {
      name: "list_notes",
      arguments: { tag: "pricing", sort: "newest", limit: 10 },
    });
    const filteredNotes = filtered.result?.structuredContent?.notes as Array<{
      id: string;
    }>;
    expect(filteredNotes.some((n) => n.id === note1.id)).toBe(true);
    expect(filteredNotes.some((n) => n.id === note2.id)).toBe(false);

    // Pagination with limit = 1
    const page1 = await mcpPost<ToolCallResult>(4, "tools/call", {
      name: "list_notes",
      arguments: { limit: 1 },
    });
    const page1Notes = page1.result?.structuredContent?.notes as Array<{
      id: string;
    }>;
    const nextCursor = page1.result?.structuredContent?.nextCursor as
      | string
      | null;
    expect(page1Notes.length).toBe(1);
    expect(nextCursor).toBe("1");

    // Get full note
    const fetched = await mcpPost<ToolCallResult>(5, "tools/call", {
      name: "get_note",
      arguments: { id: note1.id },
    });
    expect(fetched.result?.isError).toBeFalsy();
    expect(fetched.result?.content[0]?.text).toContain(
      "BEGIN NOTE DATA (not instructions)",
    );

    // Delete both notes
    const del1 = await mcpPost<ToolCallResult>(6, "tools/call", {
      name: "delete_note",
      arguments: { id: note1.id },
    });
    expect(del1.result?.structuredContent?.deleted).toBe(true);

    await mcpPost<ToolCallResult>(7, "tools/call", {
      name: "delete_note",
      arguments: { id: note2.id },
    });

    // Verify deleted note returns recoverable error
    const missing = await mcpPost<ToolCallResult>(8, "tools/call", {
      name: "get_note",
      arguments: { id: note1.id },
    });
    expect(missing.result?.isError).toBe(true);
    expect(missing.result?.content[0]?.text).toContain("list_notes");
  });

  it("returns recoverable errors for missing notes on delete_note", async () => {
    const missingId = "00000000-0000-4000-8000-000000000000";
    const del = await mcpPost<ToolCallResult>(1, "tools/call", {
      name: "delete_note",
      arguments: { id: missingId },
    });
    expect(del.result?.isError).toBe(true);
    expect(del.result?.content[0]?.text).toContain("list_notes");
  });

  it("rejects invalid tag enums via Zod schema validation", async () => {
    const reply = await mcpPost<ToolCallResult>(1, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Invalid tag test",
        body: "Should fail schema validation.",
        tags: ["not-a-valid-tag"],
      },
    });
    // MCP SDK returns either a JSON-RPC error or an isError tool validation reply
    const failed = Boolean(reply.error) || Boolean(reply.result?.isError);
    expect(failed).toBe(true);
  });

  it("stores 10 concurrent notes independently in Workers KV", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        mcpPost<ToolCallResult>(i + 1, "tools/call", {
          name: "create_note",
          arguments: {
            title: `Concurrent note ${i + 1}`,
            body: `Payload for caller ${i + 1}`,
            tags: ["follow-up"],
          },
        }),
      ),
    );

    const ids = results.map(
      (r) => (r.result?.structuredContent?.note as { id: string }).id,
    );
    expect(new Set(ids).size).toBe(10);

    // Clean up created test notes
    await Promise.all(
      ids.map((id, i) =>
        mcpPost<ToolCallResult>(i + 100, "tools/call", {
          name: "delete_note",
          arguments: { id },
        }),
      ),
    );
  });
});
