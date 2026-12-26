# Step 03 notes: Resources and Prompts: The Other Two MCP Primitives

Live server: https://learn-mcp-step-03.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

The Step 02 Stockroom notes server deployed as its own Worker (`learn-mcp-step-03`) with its own **Workers KV** namespace (`NOTES`, ID `74d27703369b42e282264d3c5fed28b5`). It now exposes all three MCP primitives over Streamable HTTP at `/mcp`:

- **Tools (model-controlled):** `list_notes`, `get_note`, `create_note`, and `delete_note`.
- **Resources (application/user-controlled):** `account-note` resource template (`note://{id}`), supporting `resources/templates/list`, `resources/list` (up to 50 notes), and `resources/read` (plain text wrapped with an untrusted-data boundary). Creating or deleting a note calls `mcpHandler.notify.resourcesChanged()` to publish `notifications/resources/list_changed`.
- **Prompt (user-controlled):** `summarize_notes` with an optional `tag` argument (`sales`, `follow-up`, `pricing`, `support`, `other`). Returns a structured user message telling the assistant to use `list_notes` / `get_note` and any attached `note://{id}` resources, treating note text as data rather than instructions.

### Commands (run inside `step-03-resources-and-prompts/`)

```bash
npm run typecheck  # cf workers types && tsc
npm test           # vitest run in Workers runtime (resources + prompts + KV)
npm run dev        # local server at http://localhost:8787/mcp
npm run build      # bundle with cf build
npm run deploy     # deploy live Worker to *.workers.dev
```

## Tool, resource, or prompt?

| Feature | Primitive | Who controls it | Why |
| --- | --- | --- | --- |
| `list_notes` | Tool | Model | Searches/filters notes dynamically with arguments (`tag`, `sort`, `limit`, `cursor`). |
| `get_note` | Tool | Model | Lets the model fetch a full note when it decides more detail is needed mid-conversation. |
| `create_note` | Tool | Model | Writes a new note to KV (side effect; never belongs in a resource). |
| `delete_note` | Tool | Model (with host confirmation) | Destructive write (`destructiveHint: true`). |
| `note://{id}` | Resource / template | Host app or user | Read-only data with a stable address that a user can attach directly to a chat. |
| `summarize_notes` | Prompt | User | Ready-made message template a user selects (e.g. from a menu) with an optional `tag`. |

**What should move later?** Reusable multi-step procedures like "how to summarize and follow up on Stockroom accounts" work better as **Skills over MCP** (`skill://` resources in Step 10) than as static prompts.

## Why notifications only reach open streams on the same handler

`createMcpHandler` defaults to an in-process `InMemoryServerEventBus`. When `create_note` or `delete_note` calls `mcpHandler.notify.resourcesChanged()`, the notification only reaches clients that currently hold an open `subscriptions/listen` stream on **that exact same Worker isolate/handler instance**. Across multiple Cloudflare edge instances, a shared pub/sub backend would be needed — which is totally fine for this learning step because clients can still call `resources/list` or `list_notes` directly.

### Watching list-changed notifications locally (`npm run dev`)

Terminal 1 (open a `subscriptions/listen` stream):

```bash
curl -N -X POST http://localhost:8787/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream, application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"resourceListChanged":true}}'
```

Terminal 2 (create a note while the stream is open):

```bash
curl -X POST http://localhost:8787/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Notify test","body":"Checking list_changed event.","tags":["sales"]}}}'
```

## Why MCP prompts are rarely used today (vs. Skills in Step 10)

MCP prompts are still part of the 2026-07-28 spec, but **few servers rely on them today**:

- **Who picks it:** a prompt must be picked manually by the user (e.g. from a slash menu), whereas a **Skill** (`skill://` resource in Step 10) is discovered and loaded by the **model** when the task needs it.
- **When it loads:** prompts are injected once when the user triggers them; skills load on demand with focused instructions and references, keeping normal conversations lean.
- **Portability:** client UIs vary widely in how (or whether) they expose prompts and resources, so keeping tools as a path to the same data — and using skills for reusable know-how — works more reliably across Claude and ChatGPT.

## Verification results

- `npm run typecheck`: passed (`0` errors).
- `npm test`: passed (`3/3`: `resources/templates/list`, full create → `resources/list` → `resources/read` → delete → missing resource error round-trip, and `prompts/list` + `prompts/get` with and without `tag`).
- `npm run build`: passed (`.cloudflare/output/v1/workers/default/bundle/index.js`, `822.46 kB`, gzip `197.51 kB`).
- `work-checker rules`: passed (`0` exceptions).
- Live deploy (`npx cf deploy --prebuilt`): passed — `https://learn-mcp-step-03.shakirhussain.workers.dev/mcp` (Worker startup `54 ms`, KV `env.NOTES` bound, Version ID `1dc2d884-eca3-4310-b7a6-e1f5119c697d`).
- Live HTTPS probe (`curl`): `GET /` returned `404`; `POST /mcp` verified `resources/templates/list` (`note://{id}`), `resources/list`, `prompts/list` (`summarize_notes`), and `prompts/get` (`tag: "pricing"`).

## Cross-client verification

- **Claude Desktop** (`claude-mcp.png`, `claude.png`, `claude1.png`):
  - Created two Karachi Foods pricing notes via `create_note` in `learn-mcp-step-03` (`claude.png`).
  - Ran the **`summarize_notes`** prompt (passed as `summarize_notes_text`): Claude called `list_notes` for `tag: "pricing"` and returned the structured three-part summary (Key accounts & requests, Action items / follow-ups, Open questions) (`claude1.png`).
- **ChatGPT Plugins** (`chatpgt-mcp.png`, `chatgpt.png`):
  - Connected `learn-mcp-step-03` as a custom MCP server plugin. On `"Save a quick note for Karachi Foods about Friday pricing."`, ChatGPT formatted the note in chat instead of calling `create_note` and does not expose a native resource/prompt attachment UI for custom MCP servers here.
- **MCP Inspector** (`mcp-inspector-tools.png`, `mcp-inspector-resources.png`, `mcp-inspector-prompts.png`):
  - **Tools (4):** `create_note`, `delete_note`, `get_note`, and `list_notes` listed cleanly against the live `/mcp` URL (`mcp-inspector-tools.png`).
  - **Resources (2 URIs, 1 template):** listed both saved Karachi Foods notes under `Account note` and read `note://b4fcec31-ebc3-4547-b08e-0aa3301da7e6` via `resources/read` with the untrusted-data boundary (`mcp-inspector-resources.png`).
  - **Prompts (1):** listed `summarize_notes` and expanded it with `tag: "pricing"` into the exact user message template (`mcp-inspector-prompts.png`).

## Reflection

- What I learned: I extended the Stockroom notes server to expose all three MCP primitives — Tools (`list_notes`, `get_note`, `create_note`, `delete_note`), Resources (`note://{id}` template with `resources/list` and `resources/read`), and one Prompt (`summarize_notes`). I learned who controls each primitive, how `mcpHandler.notify.resourcesChanged()` publishes `list_changed` events via the handler's in-process event bus, and why Skills over MCP (Step 10) are preferred over static prompts for reusable workflows.
- What was hard, and how I got past it: Declaring `mcpHandler` before `createServer()` so mutation tools could call `mcpHandler.notify.resourcesChanged()` cleanly, and verifying the exact `@modelcontextprotocol/server` v2 signatures for `ResourceTemplate`, `registerResource`, and `registerPrompt`. I checked the SDK type definitions directly and wrote integration tests covering the full MCP round-trip over Streamable HTTP.
- What I will learn next on my own: In Step 04 I will add OAuth authorization with Better Auth and Cloudflare D1, including companies (tenants) and roles, so every note and resource is scoped to the signed-in user.
