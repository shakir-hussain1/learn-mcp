# Step 08 notes: Search by Meaning with pgvector: Answers That Cite or Abstain

Live server: https://learn-mcp-step-08.shakirhussain.workers.dev/mcp   (Version ID `8ff8d3d0-b5f8-457b-bc9f-57f439fa4acf`, startup `83 ms`)
Route: FDE Hackathon
Hours: in class ___ · at home ___ · total ___
Defence video: <add your recording link here>

## What I built and how to run it

Stockroom's multi-tenant MCP server (`learn-mcp-step-08`) extended with **semantic search using pgvector on Neon** and **`@cf/baai/bge-m3` (1,024 dimensions) on Cloudflare Workers AI** via the `AI` binding — keeping vectors in the **same tables and under the same `FORCE ROW LEVEL SECURITY`** as all other business data:

- **Migration `006_pgvector_policies.sql`** ([`db/migrations/006_pgvector_policies.sql`](db/migrations/006_pgvector_policies.sql)):
  - Enables `vector` extension (`pgvector`).
  - Creates `policy_documents` and `policy_passages` (`org_id`, `document_id`, `line`, `content`, `embedding vector(1024)`), both with `ENABLE` + `FORCE ROW LEVEL SECURITY`, `USING`/`WITH CHECK`, and `TRUNCATE` revoked from `app_connector`.
  - Adds `description` and `description_embedding vector(1024)` to `products` with plain-sentence descriptions for `PROD-01`..`PROD-07`.
  - Adds HNSW cosine index `policy_passages_embedding_hnsw_idx`.
- **Embeddings helper ([`src/embed.ts`](src/embed.ts)):** calls `@cf/baai/bge-m3` via `env.AI` in production and validates every vector is exactly **1,024 finite numbers**. Falls back to a deterministic 1,024-dim embedder when `EMBED_MODE="test"` (used in Vitest and offline CI).
- **New tools:**
  - `search_sales_policy` (read-only): embeds question, finds top 3 nearest passages via `<=>` cosine distance inside `forTenant()`, cites `[document:line]`, or returns **`abstained: true`** with no passages when similarity `< 0.45`.
  - `find_products` (read-only): searches product descriptions by meaning inside `forTenant()`.
  - `add_policy_document` (admin-only): splits text into one passage per rule line, embeds via `env.AI`, and replaces the previous version in one `forTenant()` transaction (`403` for members).
- **Evaluation ([`evals/retrieval.json`](evals/retrieval.json)):** 12 fixed questions (6 per company: 5 answerable + 1 off-topic `abstain`), run via `npm run eval:retrieval` (exits `1` if top-3 accuracy or abstentions drop).

### Commands (run inside `step-08-semantic-search-pgvector/`)

```bash
npm run typecheck          # cf workers types && tsc
npm test                   # vitest run (remoteBindings: false, deterministic embedder)
npm run eval:retrieval     # 12-question retrieval eval (top-3 + abstentions)
npm run build              # cf build
npm run db:migrate         # applies 001..006 across tenant DBs
npm run embed -- <orgId>   # embeds policy rules & product descriptions into Neon
```

## Retrieval evaluation, HNSW index & cost estimate

- **Similarity threshold:** `0.45` (tuned on `evals/retrieval.json`).
- **Offline CI eval results (`npm run eval:retrieval`):** **`top-3=10/10`**, **`abstentions=2/2`** at `threshold=0.45` (off-topic queries scored `0.000` and `0.133`, well below `0.45`; all answerable policy questions scored `0.544`–`0.905`).
- **Verification summary:**
  - `npm run typecheck`: `0` errors
  - `npm test`: `4/4` passed (`tests/tenancy/retrieval.test.ts`)
  - `npm run build`: passed (`885 modules`)
  - `work-checker rules`: `0` exceptions
  - Neon migrations `001`–`006`: applied
  - `npm run db:verify-rls`: **PASS** (`rolbypassrls: false`, `rolsuper: false`, no `TRUNCATE`, fail-closed, cross-tenant `INSERT` blocked)
  - Live secrets uploaded: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEON_URL` (`NEON_OWNER_URL` not uploaded)
  - Live HTTPS probes: `GET /` → `404`, `GET /login` → `200`, `GET /.well-known/oauth-protected-resource/mcp` → `200`, unauthenticated `POST /mcp` → `401 Unauthorized` with RFC 9728 `WWW-Authenticate`
  - Live org seeded & embedded (`5eb9284a-8f1c-4511-a436-36a6ccea29aa`): 24 orders, 27 items, 9 policy passages (`discounts.md`, `returns.md`, `credit.md`), and 7 product descriptions (`PROD-01`..`PROD-07`) embedded with real `@cf/baai/bge-m3` via `cf ai run`
- **When HNSW starts to matter:** at ~9–2,000 passages, Postgres rightly chooses an exact sequential scan (sub-millisecond to a few ms). The HNSW index (`vector_cosine_ops`) pays off once a table grows past ~10,000+ rows where exact scans slow down.
- **Storage & cost per 1,000 passages:**
  - Each `vector(1024)` row uses ~4 KB (`1,024 × 4 bytes`), so 1,000 passages ≈ **4 MB** (+ HNSW overhead ~6–10 MB total).
  - Workers AI `@cf/baai/bge-m3` includes a generous daily free allowance for small policy corpora.

## Client tests

Tested the live server (`https://learn-mcp-step-08.shakirhussain.workers.dev/mcp`) with real `@cf/baai/bge-m3` embeddings in Neon pgvector under `FORCE ROW LEVEL SECURITY`:

### Claude
- `claude-mcp.png` — Custom connector `step-08-semantic-search-pgvector` connected (OAuth sign-in required). Read-only tools: `find_products`, `get_sales_summary`, `list_my_companies`, `list_orders`, `search_sales_policy`. Write/delete tools: `add_policy_document`.
- `claude.png` —
  - *"What discount can I offer on an order above PKR 50,000 without manager approval?"* → **up to 10%**, citing `discounts.md, line 1` (and `discounts.md, line 2` for 10%–15% manager approval).
  - *"Can I return opened cooking oil?"* → called `search_sales_policy`; **No, unless damaged or expired on arrival**, citing `returns.md, line 2` (and `returns.md, line 1` for unopened 14-day returns).
- `claude1.png` —
  - *"Who won the cricket world cup?"* → did not answer from sales policies (fell back to web search).
  - *"Find me tea for a cafe or office."* → returned **`PROD-04` Green Tea 500g (1,450)** and **`PROD-07` Black Tea 1kg (2,200)**.

### ChatGPT
- `chatgpt-mcp.png` — `step-08-semantic-search-pgvector` connected as a ChatGPT Plugin (`By Shakir Hussain`).
- `chatgpt.png` — *"What discount can I offer on an order above PKR 50,000 without manager approval?"* → **maximum 10%**, citing `discounts.md`, line 1 (and lines 2–3).
- `chatgpt1.png` —
  - *"Can I return opened cooking oil?"* → **Generally, no** unless damaged or expired on arrival, citing `returns.md`, line 2 (and line 1).
  - *"Who won the cricket world cup?"* → did not answer from sales policies (asked which World Cup tournament was meant).
- `chatgpt2.png` — *"Find me tea for a cafe or office."* → returned **`PROD-07` Black Tea 1kg (PKR 2,200)** and **`PROD-04` Green Tea 500g (PKR 1,450)**.

## Reflection

- What I learned: I added semantic search inside Neon using pgvector (`vector(1024)`) and `@cf/baai/bge-m3` on Workers AI, keeping every policy passage and product embedding under the same `FORCE ROW LEVEL SECURITY` and `forTenant()` transaction boundary as the rest of Stockroom's data. I learned how to cite `[document:line]`, abstain below a measured similarity threshold (`0.45`), and verify retrieval quality offline with a fixed 12-question eval set.
- What was hard, and how I got past it: Making tests and CI run cleanly with zero network access required building a deterministic 1,024-dim test embedder toggled by `EMBED_MODE="test"` and disabling `remoteBindings` in Vitest, while keeping strict 1,024-dimension validation for production `env.AI` calls.
- What I will learn next on my own: In Step 09 I will build interactive React widgets rendered directly inside Claude and ChatGPT using MCP Apps (`@modelcontextprotocol/ext-apps`).
