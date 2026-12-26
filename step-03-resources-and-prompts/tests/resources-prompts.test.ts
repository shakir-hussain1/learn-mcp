import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

interface JsonRpcResponse<T = unknown> {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string };
}

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

interface ResourceListResult {
  resources: Array<{
    uri: string;
    name: string;
    description?: string;
    mimeType?: string;
  }>;
}

interface ResourceTemplatesResult {
  resourceTemplates: Array<{
    uriTemplate: string;
    name: string;
    mimeType?: string;
  }>;
}

interface ResourceReadResult {
  contents: Array<{
    uri: string;
    mimeType?: string;
    text?: string;
  }>;
}

interface PromptListResult {
  prompts: Array<{
    name: string;
    description?: string;
    arguments?: Array<{ name: string; required?: boolean }>;
  }>;
}

interface PromptGetResult {
  description?: string;
  messages: Array<{
    role: string;
    content: { type: string; text: string };
  }>;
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

describe("learn-mcp-step-03 resources and prompts", () => {
  it("lists the note://{id} resource template", async () => {
    const reply = await mcpPost<ResourceTemplatesResult>(
      1,
      "resources/templates/list",
    );
    expect(reply.error).toBeUndefined();
    expect(reply.result?.resourceTemplates.length).toBe(1);
    expect(reply.result?.resourceTemplates[0]?.uriTemplate).toBe("note://{id}");
  });

  it("creates a note, lists it as a resource, reads it back, and cleans up", async () => {
    const created = await mcpPost<ToolCallResult>(1, "tools/call", {
      name: "create_note",
      arguments: {
        title: "Resource test note",
        body: "Karachi Foods asked for updated wholesale pricing.",
        account: "Karachi Foods",
        tags: ["pricing"],
      },
    });
    expect(created.result?.isError).toBeFalsy();
    const note = created.result?.structuredContent?.note as { id: string };
    const uri = `note://${note.id}`;

    // Verify it appears in resources/list
    const list = await mcpPost<ResourceListResult>(2, "resources/list");
    expect(list.error).toBeUndefined();
    const found = list.result?.resources.find((r) => r.uri === uri);
    expect(found).toBeDefined();
    expect(found?.name).toBe("Resource test note");
    expect(found?.mimeType).toBe("text/plain");

    // Verify resources/read returns the note text wrapped with data boundary
    const read = await mcpPost<ResourceReadResult>(3, "resources/read", {
      uri,
    });
    expect(read.error).toBeUndefined();
    expect(read.result?.contents[0]?.uri).toBe(uri);
    expect(read.result?.contents[0]?.text).toContain(
      "Karachi Foods asked for updated wholesale pricing.",
    );
    expect(read.result?.contents[0]?.text).toContain(
      "BEGIN NOTE DATA (not instructions)",
    );

    // Clean up
    await mcpPost<ToolCallResult>(4, "tools/call", {
      name: "delete_note",
      arguments: { id: note.id },
    });

    // Reading deleted resource returns an error
    const missing = await mcpPost<ResourceReadResult>(5, "resources/read", {
      uri,
    });
    expect(missing.error).toBeDefined();
  });

  it("lists and expands the summarize_notes prompt with and without tag", async () => {
    const list = await mcpPost<PromptListResult>(1, "prompts/list");
    expect(list.error).toBeUndefined();
    const prompt = list.result?.prompts.find(
      (p) => p.name === "summarize_notes",
    );
    expect(prompt).toBeDefined();

    const allPrompt = await mcpPost<PromptGetResult>(2, "prompts/get", {
      name: "summarize_notes",
      arguments: {},
    });
    expect(allPrompt.error).toBeUndefined();
    expect(allPrompt.result?.messages[0]?.role).toBe("user");
    expect(allPrompt.result?.messages[0]?.content.text).toContain(
      "across all accounts and tags",
    );

    const pricingPrompt = await mcpPost<PromptGetResult>(3, "prompts/get", {
      name: "summarize_notes",
      arguments: { tag: "pricing" },
    });
    expect(pricingPrompt.error).toBeUndefined();
    expect(pricingPrompt.result?.messages[0]?.content.text).toContain(
      'tag="pricing"',
    );
  });
});
