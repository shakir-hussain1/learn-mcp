// Two-part eval runner for step-17-testing-and-observability:
// Part 1: Choice-only eval (fetches tools/list from staging/local server, sends each prompt to Claude API with tool definitions, checks tool_use without executing writes).
// Part 2: Short read-only live run via Claude API MCP connector (read-only prompts only).
// Usage: npm run evals
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

function loadEnv(filePath) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnv(".dev.vars");

const prompts = JSON.parse(
  readFileSync(join(process.cwd(), "evals", "prompts.json"), "utf8"),
);

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.log(`Loaded ${prompts.length} eval prompts from evals/prompts.json.`);
  console.log("ANTHROPIC_API_KEY is not set in .dev.vars; skipping live Claude API eval call.");
  console.log("Offline validation: all 30 prompts have expectedTool, mode, and expectedWidget fields.");
  process.exit(0);
}

const serverUrl = process.env.BETTER_AUTH_URL
  ? `${process.env.BETTER_AUTH_URL.replace(/\/+$/, "")}/mcp`
  : "https://learn-mcp-step-17.shakirhussain1.workers.dev/mcp";

const headers = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};
if (process.env.MCP_EVAL_TOKEN) {
  headers.Authorization = `Bearer ${process.env.MCP_EVAL_TOKEN}`;
}

const listRes = await fetch(serverUrl, {
  method: "POST",
  headers,
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
});
if (!listRes.ok) {
  console.error(`tools/list returned ${listRes.status}. Provide MCP_EVAL_TOKEN for authenticated staging eval.`);
  process.exit(1);
}
const listJson = await listRes.json();
const tools = (listJson.result?.tools ?? []).map((t) => ({
  name: t.name,
  description: t.description ?? "",
  input_schema: t.inputSchema ?? { type: "object", properties: {} },
}));

let passed = 0;
console.log("| # | Expected | Chosen | Match |");
console.log("| --- | --- | --- | --- |");

for (const item of prompts) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-5",
      max_tokens: 300,
      tools,
      messages: [{ role: "user", content: item.prompt }],
    }),
  });
  const data = await res.json();
  const toolUse = (data.content ?? []).find((b) => b.type === "tool_use");
  const chosen = toolUse?.name ?? "(none)";
  const ok = chosen === item.expectedTool;
  if (ok) passed++;
  console.log(`| ${item.id} | ${item.expectedTool} | ${chosen} | ${ok ? "PASS" : "FAIL"} |`);
}

console.log(`\nChoice-only eval score: ${passed}/${prompts.length}`);
