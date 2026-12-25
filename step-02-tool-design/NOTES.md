# Step 02 notes: Designing Good Tools

Live server: https://learn-mcp-step-02.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

A stateless remote MCP server (`learn-mcp-step-02`) on Cloudflare Workers backed by a **Workers KV** namespace (`NOTES`, ID `87c658749acd437f814dd09b8cedc802`). It exposes four focused account-notes tools over Streamable HTTP at `/mcp` (no auth yet):

- **`list_notes`** (`readOnlyHint: true`): lists short note summaries with optional `tag` filter (`sales`, `follow-up`, `pricing`, `support`, `other`), `sort` (`newest` / `oldest`), `limit` (1–50), and `cursor` pagination.
- **`get_note`** (`readOnlyHint: true`): fetches one note's full text and metadata by UUID, clearly framed as untrusted user-stored data.
- **`create_note`** (`readOnlyHint: false`, `destructiveHint: false`): validates and saves a new account note in Workers KV.
- **`delete_note`** (`readOnlyHint: false`, `destructiveHint: true`): permanently deletes a note by UUID and returns a clear recoverable error if the ID does not exist.

A deliberately weak comparison example lives separately in [`src/bad-tool-example.ts`](src/bad-tool-example.ts) (not registered on the live server) and is analyzed in [`tool-design-comparison.md`](tool-design-comparison.md).

### Commands (run inside `step-02-tool-design/`)

```bash
npm run typecheck  # cf workers types && tsc
npm test           # vitest run in Workers runtime (with local KV)
npm run dev        # local server at http://localhost:8787/mcp
npm run build      # bundle with cf build
npm run deploy     # deploy live Worker to *.workers.dev
```

## My decisions

- **Why Workers KV instead of memory:** Cloudflare may run many copies (isolates) of the Worker across regions. A note kept in a module-level `Map` disappears on recycle or when another isolate handles the next request. KV is shared across every copy of the Worker (eventually consistent, up to ~1 minute across regions, which fits notes).
- **How Claude and ChatGPT use annotations:** `readOnlyHint: true` marks `list_notes` and `get_note` as safe reads, while `destructiveHint: true` on `delete_note` lets the host show confirmation prompts before removing data permanently.
- **Tight Zod 4 schemas:** every input and output schema is wrapped in `z.object(...)`, using `z.enum` for tags and sort order, UUID validation on `id`, and min/max lengths on all strings.
- **Recoverable errors:** missing notes on `get_note` and `delete_note` return `{ isError: true, content: [...] }` telling the model to call `list_notes` first instead of throwing opaque exceptions.
- **Untrusted data notice:** note contents are explicitly labeled as data, not instructions, to reduce prompt-injection risk.

## Verification results

- `npm run typecheck`: passed (`0` errors).
- `npm test`: passed (`6/6`, including CRUD round-trip, tag filtering, pagination, invalid enum rejection, missing-note recovery, and 10 concurrent `create_note` calls in Workers KV).
- `npm run build`: passed (`.cloudflare/output/v1/workers/default/bundle/index.js`, `812.63 kB`, gzip `194.60 kB`).
- `work-checker rules`: passed (`0` exceptions).
- Live deploy (`npx cf deploy --prebuilt`): passed — `https://learn-mcp-step-02.shakirhussain.workers.dev/mcp` (Worker startup `68 ms`, KV `env.NOTES` bound, Version ID `b3a683b9-6ed7-45ab-8396-47df06550097`).
- Live HTTPS CRUD probe (`curl`): `GET /` returned `404`; `POST /mcp` verified `tools/list` (all 4 tools and annotations), `create_note`, `get_note` (with untrusted data framing), and `delete_note` (smoke test note cleaned up).

## Cross-client verification

- **Claude Desktop** (`claude-desktop-mcp.png`, `claude-desktop-chat.png`): connected to `https://learn-mcp-step-02.shakirhussain.workers.dev/mcp` with read-only tools (`get_note`, `list_notes`) and write/delete tools (`create_note`, `delete_note`) (`No sign-in required`). All 5 prompts picked the right tool end to end:
  1. `"Save a quick note: called Ali at Karachi Foods..."` → **`create_note`** (saved with `sales`, `pricing` tags).
  2. `"Show me all my pricing notes, newest first."` → **`list_notes`** (`tag: "pricing"`).
  3. `"Open the full details of that Karachi Foods note."` → **`get_note`**.
  4. `"Remove the note about Karachi Foods."` → **`delete_note`**.
  5. `"Do I have any support notes saved right now?"` → **`list_notes`** (`tag: "support"`, none found).
- **ChatGPT Plugins** (`chatgpt-mcp.png`, `chatgpt-chat1.png`, `chatgpt-chat2.png`): added `learn-mcp-step-02` (v1.0.0) as a custom MCP server plugin.
  - On prompt 1 (*"Save a quick note..."*), ChatGPT formatted the note in chat instead of calling `create_note` (without naming/mentioning the plugin).
  - On prompts 2 and 5, ChatGPT **did** call **`list_notes`** against the saved collection (`0 results` for `pricing`, `0 saved` for `support`).
  - Because prompt 1 was not saved, prompts 3 and 4 had no saved note to open or delete.
  - **Tool-selection takeaway:** in ChatGPT, either tag `@learn-mcp-step-02` on the save prompt, or start `create_note`'s description with `"Save a quick account note..."` so it matches natural phrasing even more closely.

## Five tool-selection prompts to test in Claude and ChatGPT

Try these without naming any tool:

1. *"Save a quick note: called Ali at Karachi Foods, he wants the updated price list on Friday. Tag it as sales and pricing."* → should pick **`create_note`**.
2. *"Show me all my pricing notes, newest first."* → should pick **`list_notes`** (with `tag: "pricing"`).
3. *"Open the full details of that Karachi Foods note."* → should pick **`get_note`**.
4. *"Remove the note about Karachi Foods."* → should pick **`delete_note`** (and may prompt for confirmation because `destructiveHint: true`).
5. *"Do I have any support notes saved right now?"* → should pick **`list_notes`** (with `tag: "support"`).

## Reflection

- What I learned: I refactored the step 1 server into four well-designed Stockroom notes tools backed by Cloudflare Workers KV (`env.NOTES`). I learned how tool names and opening descriptions guide on-demand tool discovery, why tight Zod 4 enums and limits prevent bad calls early, how `structuredContent` pairs with readable text summaries, and why `destructiveHint: true` and recoverable `isError: true` responses make MCP tools safer and more reliable.
- What was hard, and how I got past it: Designing clean pagination and filtering on top of Workers KV required listing keys safely, sorting consistently, and returning short summaries instead of full note bodies to protect the model's context window. Comparing our toolset against the deliberately bad `manage_item` example also clarified why splitting read and delete operations beats one giant `action` tool.
- What I will learn next on my own: In Step 03 I will add the other two MCP primitives — Resources and Prompts — and test how Claude and ChatGPT handle them alongside Tools.
