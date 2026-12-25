# Step 01 notes: Hello World: A Minimal Remote MCP Server on Cloudflare

Live server: https://learn-mcp-step-01.shakirhussain.workers.dev/mcp
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

A minimal, stateless remote MCP server named `learn-mcp-step-01` running on Cloudflare Workers and speaking Streamable HTTP at `/mcp` (no auth yet). It exposes two read-only tools built with Zod 4 schemas and MCP SDK v2 (`@modelcontextprotocol/server` 2.6.0) via Cloudflare's `createMcpHandler` (`agents/mcp/server` 0.38.1):

- **`greet`**: takes a required `name` string (trimmed, 1–100 chars) and returns a friendly Stockroom greeting as both text content and `structuredContent` (`{ greeting, name }`).
- **`get_time`**: takes an optional IANA `timezone` string (defaults to `UTC`) and returns the current date/time (`{ timezone, iso, formatted }`), or a clear recoverable `isError: true` message for an invalid timezone.

### Project files

- `package.json`: pins runtime and dev dependencies (`agents`, `@modelcontextprotocol/server`, `zod`, `cf`, `@cloudflare/vite-plugin`, `@cloudflare/vitest-plugin`, `typescript` 7, `vite`, `vitest`, `@types/node`) and defines `dev`, `build`, `deploy`, `typecheck`, and `test`.
- `cloudflare.config.ts`: typed `cf` 1.0 config naming the Worker `learn-mcp-step-01`, pointing at `./src/index.ts`, and setting `compatibilityDate: "2026-12-25"` (UTC) with no `nodejs_compat` flag (on by default since 2026-08-04).
- `vite.config.ts`: enables `@cloudflare/vite-plugin` so `cf` builds and serves the Worker inside the real Workers runtime.
- `vitest.config.ts`: wires `@cloudflare/vitest-plugin` (`config: true`) so tests run inside the Workers runtime using `cloudflare.config.ts`.
- `tsconfig.json`: strict TypeScript 7 configuration for type-checking only (`noEmit: true`, `moduleResolution: "bundler"`, `allowImportingTsExtensions: true`, `isolatedModules: true`, includes `.cloudflare/types`, `types: ["node"]`).
- `src/index.ts`: defines the two Zod-validated tools inside a `createServer()` factory called on every request, and creates `createMcpHandler(createServer)` once at module scope.
- `tests/stateless.test.ts`: runs 5 tests inside the Workers runtime, including 20 concurrent `greet` calls verifying no caller's name leaks into another caller's reply.

### Commands (run inside `step-01-hello-world/`)

```bash
npm install        # install pinned dependencies (already done locally)
npm run typecheck  # cf workers types && tsc
npm test           # vitest run in the Workers runtime
npm run dev        # start local Worker at http://localhost:8787/mcp
npm run build      # bundle with cf build (Vite plugin)
npx cf deploy --prebuilt --dry-run  # preview upload size without deploying
npx cf auth login  # sign in to your Cloudflare account (browser approval)
npm run deploy     # deploy live Worker to *.workers.dev
```

To inspect locally with the MCP Inspector while `npm run dev` is running:

```bash
npx @modelcontextprotocol/inspector
```

Connect using **Streamable HTTP** transport to `http://localhost:8787/mcp`, click **List Tools**, and test `greet` and `get_time`.

## My decisions

- **Stateless handler lifetime:** `mcpHandler = createMcpHandler(createServer)` is created once at module level because it holds no request data. `createServer()` builds a brand-new `McpServer` and registers both tools on every incoming request.
- **What would break if `McpServer` were created once at module level:** module-scope objects live for the entire lifetime of a Worker isolate. Concurrent requests handled by the same isolate would share one `McpServer` instance and its internal transport/request state, which can cause errors (already serving another request), mixed-up responses, or leaked caller data between users.
- **Strict Zod 4 schemas:** every input and output schema is wrapped in `z.object(...)` (required by SDK v2), with `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.
- **Recoverable errors:** invalid IANA timezones in `get_time` return `{ isError: true, content: [...] }` with example valid timezones instead of throwing an opaque exception.
- **UTC compatibility date:** set to `2026-12-25` (UTC) with no `nodejs_compat` flag because Node.js compatibility is enabled by default for dates from `2026-08-04`.
- **Host header check in tests:** `createMcpHandler` validates the HTTP `Host` header against allowed hostnames. In Vitest, calling `exports.default.fetch(new Request("http://localhost/mcp", ...))` does not attach a `Host` header automatically, so the test helper passes `Host: "localhost"` just like a real HTTP client does (without weakening server security).

## Verification results

- `npm run typecheck`: passed (`0` errors).
- `npm test`: passed (`5/5`, including 20 concurrent `greet` calls).
- `npm run build`: passed (`.cloudflare/output/v1/workers/default/bundle/index.js`, `805.39 kB`, gzip `192.50 kB`).
- `npx cf deploy --prebuilt --dry-run`: passed (`Total Upload: 786.52 KiB / gzip: 186.86 KiB`, `No bindings found.`).
- Live deploy (`npx cf deploy --prebuilt`): passed — `https://learn-mcp-step-01.shakirhussain.workers.dev/mcp` (Worker startup `60 ms`, Version ID `ce0bb3cd-399b-49d6-89ae-92133248d73c`).
- Live HTTPS probe (`curl`): `GET /` returned `404`; `POST /mcp` returned both tools (`greet`, `get_time`), greeted `Shakir`, and returned current PKT time for `Asia/Karachi`.

## Cross-client verification

- **claude.ai** (`claude-ai-chat.png`, `claude-ai-mcp.png`): connected to `https://learn-mcp-step-01.shakirhussain.workers.dev/mcp` as a custom connector (`No sign-in required`). Called `greet` (`"Hello, Shakir! Welcome to Stockroom's MCP server."`) and `get_time` for `Asia/Karachi` (`1:22 AM on Saturday, December 26, 2026`).
- **Claude Desktop** (`claude-desktop-chat.png`, `claude-desktop-mcp.png`): connected to the same `/mcp` URL with read-only tools `get_time` and `greet` (`No sign-in required`). Called `greet` (`"Hello, Shakir! Welcome to Stockroom's MCP server."`) and `get_time` for `Asia/Karachi` (`12:35 AM on Saturday, December 26, 2026`).
- **ChatGPT Plugins** (`chatgpt-chat.png`, `chatgpt-mcp.png`): added `learn-mcp-step-01` (v1.0.0) as a custom MCP server plugin. Invoked `@learn-mcp-step-01` to call `greet` (`"Hello, Shakir! Welcome to Stockroom's MCP server."`) and asked for the current time in `Asia/Karachi` (`12:43 AM PKT`).

## Reflection

- What I learned: I built and deployed a minimal stateless remote MCP server (`learn-mcp-step-01`) on Cloudflare Workers over Streamable HTTP at `/mcp` using `createMcpHandler` (`agents/mcp/server`), MCP SDK v2 (`@modelcontextprotocol/server`), and Zod 4. I learned why the handler is created once at module level while the `McpServer` factory runs fresh per request, why `compatibilityDate` must be in UTC without extra flags, and how one deployed HTTPS endpoint connects cleanly to claude.ai, Claude Desktop, and ChatGPT Plugins.
- What was hard, and how I got past it: During setup and deployment I ran into a few real blockers: Vitest returned `403` until the test helper passed an explicit `Host: "localhost"` header, TypeScript 7 flagged the `.ts` import in `cloudflare.config.ts` until `allowImportingTsExtensions` was enabled, my first `cf deploy` hit a temporary Cloudflare `502 Bad Gateway`, and my brand-new account needed a `workers.dev` subdomain (`shakirhussain.workers.dev`) registered plus a token refresh before deploying. I fixed each one systematically, verified all 5 automated tests (including 20 concurrent `greet` calls), probed the live `/mcp` URL with `curl`, and confirmed both tools in Claude and ChatGPT.
- What I will learn next on my own: In Step 02 I will learn how to design stronger, clearer MCP tools with better descriptions, input/output schemas, annotations, and persistent storage using Cloudflare Workers KV, and I will also inspect tool requests and responses directly with the MCP Inspector.
